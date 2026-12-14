#!/usr/bin/env bun
/**
 * Minimal egress allowlist proxy for a sandbox environment.
 *
 * - HTTP: absolute-form requests are checked by host and forwarded.
 * - HTTPS: CONNECT is checked by host, resolved, and tunneled.
 * - Private/link-local destinations are refused even when a name resolves to one.
 *
 * It intentionally does not inspect TLS or rewrite bodies. The allowlist is the
 * boundary; logs are the audit trail.
 */
import dns from "node:dns/promises";
import { readFileSync, statSync } from "node:fs";
import http from "node:http";
import net from "node:net";

const PORT = Number(process.env.SANDBOX_PROXY_PORT ?? 8080);
const ALLOWLIST_FILE = process.env.SANDBOX_ALLOWLIST_FILE?.trim() || "";

function parseAllowlist(raw: string): string[] {
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((entry): entry is string => typeof entry === "string")
			: [];
	} catch {
		return [];
	}
}

let allow: string[] = parseAllowlist(process.env.SANDBOX_ALLOWLIST ?? "[]");
let lastMtimeMs = -1;

function currentAllowlist(): string[] {
	if (!ALLOWLIST_FILE) return allow;
	try {
		const stat = statSync(ALLOWLIST_FILE);
		if (stat.mtimeMs !== lastMtimeMs) {
			allow = parseAllowlist(readFileSync(ALLOWLIST_FILE, "utf8"));
			lastMtimeMs = stat.mtimeMs;
		}
	} catch {
		// Keep the last valid allowlist if the host file is temporarily unavailable.
	}
	return allow;
}

function normalize(host: string): string {
	return host.trim().toLowerCase().replace(/\.$/, "");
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

function privateAddress(address: string): boolean {
	if (net.isIPv4(address)) {
		const [a = 0, b = 0] = address.split(".").map(Number);
		return (
			a === 10 ||
			a === 127 ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			a === 0
		);
	}
	if (net.isIPv6(address)) {
		const value = address.toLowerCase();
		return (
			value === "::1" ||
			value.startsWith("fc") ||
			value.startsWith("fd") ||
			value.startsWith("fe80:")
		);
	}
	return true;
}

async function resolvePublic(host: string): Promise<string | null> {
	if (net.isIP(host)) return privateAddress(host) ? null : host;
	try {
		const addresses = await dns.lookup(host, { all: true });
		if (addresses.length === 0) return null;
		if (addresses.some((entry) => privateAddress(entry.address))) return null;
		return addresses[0]?.address ?? null;
	} catch {
		return null;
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
	if (!allowedHost(url.hostname)) {
		console.log(`DENY ${req.method} ${url.host}`);
		deny(res, `${url.hostname} is not on the allowlist`);
		return;
	}
	void resolvePublic(url.hostname).then((address) => {
		if (!address) {
			console.log(`DENY ${req.method} ${url.host} (private or unresolved)`);
			deny(res, `${url.hostname} resolves to a private address`);
			return;
		}
		const upstream = http.request(
			{
				host: address,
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
	const [host = "", rawPort = "443"] = (req.url ?? "").split(":");
	const port = Number(rawPort);
	if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
		deny(socket, "invalid CONNECT target");
		return;
	}
	if (!allowedHost(host)) {
		console.log(`DENY CONNECT ${host}:${port}`);
		deny(socket, `${host} is not on the allowlist`);
		return;
	}
	void resolvePublic(host).then((address) => {
		if (!address) {
			console.log(`DENY CONNECT ${host}:${port} (private or unresolved)`);
			deny(socket, `${host} resolves to a private address`);
			return;
		}
		const upstream = net.connect(port, address, () => {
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
		`sandbox proxy listening on :${PORT}; ${currentAllowlist().length} allowlist entries`,
	);
});
