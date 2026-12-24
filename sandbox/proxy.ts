#!/usr/bin/env bun
/**
 * Minimal egress allowlist proxy for a sandbox environment.
 *
 * - HTTP: absolute-form requests are checked by host/IP and forwarded.
 * - HTTPS: CONNECT is checked by host/IP, resolved, and tunneled.
 * - Private/VPN destinations are refused unless the resolved IP falls inside an
 *   explicitly approved RFC1918 / CGNAT (100.64.0.0/10) / IPv6 ULA CIDR range.
 * - Loopback (127.0.0.0/8, ::1), unspecified (0.0.0.0/8, ::), and link-local /
 *   cloud metadata (169.254.0.0/16, fe80::/10) are always refused.
 * - Hostnames must still match the domain allowlist even when they resolve to
 *   an approved private/VPN range.
 *
 * It intentionally does not inspect TLS or rewrite bodies. The allowlist and
 * private CIDR list are the boundary; logs are the audit trail.
 */
import dns from "node:dns/promises";
import { readFileSync, statSync } from "node:fs";
import http from "node:http";
import net from "node:net";

const PORT = Number(process.env.SANDBOX_PROXY_PORT ?? 8080);
const ALLOWLIST_FILE = process.env.SANDBOX_ALLOWLIST_FILE?.trim() || "";
const PRIVATE_CIDRS_FILE = process.env.SANDBOX_PRIVATE_CIDRS_FILE?.trim() || "";

interface ParsedCidr {
	family: 4 | 6;
	value: bigint;
	prefix: number;
	bits: number;
}

function parseStringArray(raw: string): string[] {
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((entry): entry is string => typeof entry === "string")
			: [];
	} catch {
		return [];
	}
}

function ipv4ToBigInt(ip: string): bigint | null {
	const parts = ip.split(".");
	if (parts.length !== 4) return null;
	let out = 0n;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const n = Number(part);
		if (n < 0 || n > 255) return null;
		out = (out << 8n) | BigInt(n);
	}
	return out;
}

function ipv6ToBigInt(raw: string): bigint | null {
	let ip = raw.toLowerCase();
	const v4Idx = ip.lastIndexOf(":");
	if (ip.includes(".")) {
		if (v4Idx < 0) return null;
		const v4 = ipv4ToBigInt(ip.slice(v4Idx + 1));
		if (v4 === null) return null;
		const hi = ((v4 >> 16n) & 0xffffn).toString(16);
		const lo = (v4 & 0xffffn).toString(16);
		ip = `${ip.slice(0, v4Idx)}:${hi}:${lo}`;
	}
	const halves = ip.split("::");
	if (halves.length > 2) return null;
	const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
	const missing = 8 - left.length - right.length;
	if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) {
		return null;
	}
	const groups = [...left, ...new Array<string>(Math.max(0, missing)).fill("0"), ...right];
	if (groups.length !== 8) return null;
	let out = 0n;
	for (const group of groups) {
		if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
		out = (out << 16n) | BigInt(Number.parseInt(group, 16));
	}
	return out;
}

function parseCidr(raw: string): ParsedCidr | null {
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed) return null;
	const slash = trimmed.indexOf("/");
	const ipPart = slash >= 0 ? trimmed.slice(0, slash) : trimmed;
	const family = net.isIP(ipPart);
	if (family !== 4 && family !== 6) return null;
	const bits = family === 4 ? 32 : 128;
	let prefix = bits;
	if (slash >= 0) {
		const prefixRaw = trimmed.slice(slash + 1);
		if (!/^\d+$/.test(prefixRaw)) return null;
		prefix = Number.parseInt(prefixRaw, 10);
		if (prefix < 0 || prefix > bits) return null;
	}
	const value = family === 4 ? ipv4ToBigInt(ipPart) : ipv6ToBigInt(ipPart);
	if (value === null) return null;
	return { family, value, prefix, bits };
}

function matchesCidr(ip: ParsedCidr, cidr: ParsedCidr): boolean {
	if (ip.family !== cidr.family) return false;
	const shift = BigInt(ip.bits - cidr.prefix);
	return ip.value >> shift === cidr.value >> shift;
}

function unwrapIp(raw: string): ParsedCidr | null {
	const parsed = parseCidr(raw.replace(/^\[|\]$/g, ""));
	if (!parsed) return null;
	if (parsed.family === 6 && parsed.value >> 32n === 0xffffn) {
		return { family: 4, value: parsed.value & 0xffffffffn, prefix: 32, bits: 32 };
	}
	return parsed;
}

function mustParseCidr(raw: string): ParsedCidr {
	const parsed = parseCidr(raw);
	if (!parsed) throw new Error(`Invalid CIDR literal: ${raw}`);
	return parsed;
}

const FORBIDDEN_V4 = ["0.0.0.0/8", "127.0.0.0/8", "169.254.0.0/16"].map(mustParseCidr);
const FORBIDDEN_V6 = ["::/128", "::1/128", "fe80::/10"].map(mustParseCidr);
const ALLOWED_PRIVATE_SUPERNETS = [
	"10.0.0.0/8",
	"172.16.0.0/12",
	"192.168.0.0/16",
	"100.64.0.0/10",
	"fc00::/7",
].map(mustParseCidr);

function isForbiddenIp(ip: ParsedCidr): boolean {
	const list = ip.family === 4 ? FORBIDDEN_V4 : FORBIDDEN_V6;
	return list.some((cidr) => matchesCidr(ip, cidr));
}

function isPrivateOrVpnIp(ip: ParsedCidr): boolean {
	return ALLOWED_PRIVATE_SUPERNETS.some((cidr) => matchesCidr(ip, cidr));
}

function isAllowedPrivateSupernet(cidr: ParsedCidr): boolean {
	const minPrefix = cidr.family === 4 ? 8 : 7;
	if (cidr.prefix < minPrefix) return false;
	return ALLOWED_PRIVATE_SUPERNETS.some(
		(parent) =>
			parent.family === cidr.family && cidr.prefix >= parent.prefix && matchesCidr(cidr, parent),
	);
}

let allow: string[] = parseStringArray(process.env.SANDBOX_ALLOWLIST ?? "[]");
let lastAllowMtimeMs = -1;

let privateCidrs: ParsedCidr[] = parseStringArray(process.env.SANDBOX_PRIVATE_CIDRS ?? "[]")
	.map(parseCidr)
	.filter((entry): entry is ParsedCidr => entry !== null && isAllowedPrivateSupernet(entry));
let lastCidrsMtimeMs = -1;

function currentAllowlist(): string[] {
	if (!ALLOWLIST_FILE) return allow;
	try {
		const stat = statSync(ALLOWLIST_FILE);
		if (stat.mtimeMs !== lastAllowMtimeMs) {
			allow = parseStringArray(readFileSync(ALLOWLIST_FILE, "utf8"));
			lastAllowMtimeMs = stat.mtimeMs;
		}
	} catch {
		// Keep the last valid allowlist if the host file is temporarily unavailable.
	}
	return allow;
}

function currentPrivateCidrs(): ParsedCidr[] {
	if (!PRIVATE_CIDRS_FILE) return privateCidrs;
	try {
		const stat = statSync(PRIVATE_CIDRS_FILE);
		if (stat.mtimeMs !== lastCidrsMtimeMs) {
			privateCidrs = parseStringArray(readFileSync(PRIVATE_CIDRS_FILE, "utf8"))
				.map(parseCidr)
				.filter((entry): entry is ParsedCidr => entry !== null && isAllowedPrivateSupernet(entry));
			lastCidrsMtimeMs = stat.mtimeMs;
		}
	} catch {
		// Keep the last valid CIDR list if the host file is temporarily unavailable.
	}
	return privateCidrs;
}

function normalize(host: string): string {
	return host
		.trim()
		.toLowerCase()
		.replace(/^\[|\]$/g, "")
		.replace(/\.$/, "");
}

function allowedHost(host: string): boolean {
	const wanted = normalize(host);
	return currentAllowlist().some((entry) => {
		const rule = normalize(entry);
		if (rule.startsWith("*.")) {
			const suffix = rule.slice(1);
			return wanted.endsWith(suffix) && wanted.length > suffix.length;
		}
		return wanted === rule;
	});
}

function ipAllowedByPrivateCidrs(ip: ParsedCidr): boolean {
	return currentPrivateCidrs().some((cidr) => matchesCidr(ip, cidr));
}

function splitHostPort(target: string): { host: string; port: number } | null {
	const trimmed = target.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith("[")) {
		const close = trimmed.indexOf("]");
		if (close < 0) return null;
		const host = trimmed.slice(1, close);
		const rest = trimmed.slice(close + 1);
		const port = rest.startsWith(":") ? Number(rest.slice(1)) : 443;
		if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
		return { host, port };
	}
	const colon = trimmed.lastIndexOf(":");
	const host = colon >= 0 ? trimmed.slice(0, colon) : trimmed;
	const port = colon >= 0 ? Number(trimmed.slice(colon + 1)) : 443;
	if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
	return { host, port };
}

type ResolveOutcome =
	{ ok: true; address: string } | { ok: false; reason: string; logSuffix: string };

async function resolveTarget(rawHost: string): Promise<ResolveOutcome> {
	const host = normalize(rawHost);
	const literal = unwrapIp(host);
	if (literal) {
		if (isForbiddenIp(literal)) {
			return {
				ok: false,
				reason: `${host} is a forbidden loopback or link-local address`,
				logSuffix: "forbidden address",
			};
		}
		if (isPrivateOrVpnIp(literal)) {
			if (ipAllowedByPrivateCidrs(literal)) {
				return { ok: true, address: host };
			}
			return {
				ok: false,
				reason: `${host} is a private address not in the approved VPN/CIDR ranges`,
				logSuffix: `private IP ${host} not in privateCidrs`,
			};
		}
		if (!allowedHost(host)) {
			return {
				ok: false,
				reason: `${host} is not on the allowlist`,
				logSuffix: "not on allowlist",
			};
		}
		return { ok: true, address: host };
	}

	if (!allowedHost(host)) {
		return {
			ok: false,
			reason: `${host} is not on the allowlist`,
			logSuffix: "not on allowlist",
		};
	}

	try {
		const addresses = await dns.lookup(host, { all: true });
		if (addresses.length === 0) {
			return {
				ok: false,
				reason: `${host} did not resolve`,
				logSuffix: "unresolved",
			};
		}
		for (const entry of addresses) {
			const parsed = unwrapIp(entry.address);
			if (!parsed || isForbiddenIp(parsed)) {
				return {
					ok: false,
					reason: `${host} resolves to a forbidden address (${entry.address})`,
					logSuffix: `forbidden IP ${entry.address}`,
				};
			}
			if (isPrivateOrVpnIp(parsed) && !ipAllowedByPrivateCidrs(parsed)) {
				return {
					ok: false,
					reason: `${host} resolves to private address ${entry.address} — add its CIDR range in Settings > Sandbox > Network`,
					logSuffix: `private IP ${entry.address} not in privateCidrs`,
				};
			}
		}
		return { ok: true, address: addresses[0]?.address ?? "" };
	} catch {
		return {
			ok: false,
			reason: `${host} could not be resolved`,
			logSuffix: "unresolved",
		};
	}
}

function deny(socket: net.Socket | http.ServerResponse, message: string): void {
	const text = `sandbox egress denied: ${message}\n`;
	if ("writeHead" in socket) {
		socket.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
		socket.end(text);
		return;
	}
	socket.end(
		`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\ncontent-length: ${Buffer.byteLength(text)}\r\nconnection: close\r\n\r\n${text}`,
	);
}

const server = http.createServer((req, res) => {
	const target = req.url ?? "";
	let url: URL;
	try {
		url = new URL(target.startsWith("http") ? target : `http://${req.headers.host ?? ""}${target}`);
	} catch {
		res.writeHead(400).end("bad request\n");
		return;
	}
	void resolveTarget(url.hostname).then((outcome) => {
		if (!outcome.ok) {
			console.log(`DENY ${req.method} ${url.host} (${outcome.logSuffix})`);
			deny(res, outcome.reason);
			return;
		}
		const upstream = http.request(
			{
				host: outcome.address,
				port: url.port || 80,
				method: req.method,
				path: `${url.pathname}${url.search}`,
				headers: { ...req.headers, host: url.host },
			},
			(response) => {
				res.writeHead(response.statusCode ?? 502, response.headers);
				response.pipe(res);
			},
		);
		upstream.on("error", () => {
			if (!res.headersSent) res.writeHead(502);
			res.end("upstream failed\n");
		});
		req.pipe(upstream);
	});
});

server.on("connect", (req, socket, head) => {
	const parsed = splitHostPort(req.url ?? "");
	if (!parsed) {
		deny(socket, "invalid CONNECT target");
		return;
	}
	const { host, port } = parsed;
	void resolveTarget(host).then((outcome) => {
		if (!outcome.ok) {
			console.log(`DENY CONNECT ${host}:${port} (${outcome.logSuffix})`);
			deny(socket, outcome.reason);
			return;
		}
		const upstream = net.connect(port, outcome.address, () => {
			socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
			if (head.length > 0) upstream.write(head);
			upstream.pipe(socket);
			socket.pipe(upstream);
		});
		upstream.on("error", () => socket.destroy());
		socket.on("error", () => upstream.destroy());
	});
});

server.listen(PORT, "0.0.0.0", () => {
	console.log(
		`sandbox proxy listening on :${PORT}; ${currentAllowlist().length} allowlist entries; ${currentPrivateCidrs().length} private CIDRs`,
	);
});
