#!/usr/bin/env bun
/**
 * Ingress proxy for a sandbox environment.
 *
 * The host publishes one random loopback port for this container. A browser
 * reaches a service by naming its container port in the Host header:
 *
 *   http://p5173.localhost:<published>/
 *   http://5173.sandbox.localhost:<published>/
 *   http://localhost:<published>/p/5173/   (path fallback)
 *
 * The proxy forwards to the app container on the environment network.
 */
import http from "node:http";
import net from "node:net";

const APP = process.env.SANDBOX_APP;
const PORT = Number(process.env.SANDBOX_INGRESS_PORT ?? 8080);

if (!APP) throw new Error("SANDBOX_APP is required");

function targetPort(req: http.IncomingMessage): number | null {
	const host = (req.headers.host ?? "").split(":")[0]?.toLowerCase() ?? "";
	const hostMatch = /^(?:p(\d+)|(\d+)\.sandbox)\.localhost$/.exec(host);
	if (hostMatch) return Number(hostMatch[1] ?? hostMatch[2]);
	const pathMatch = /^\/p\/(\d+)(?:\/|$)/.exec(req.url ?? "");
	return pathMatch ? Number(pathMatch[1]) : null;
}

function pathFor(req: http.IncomingMessage): string {
	const match = /^\/p\/\d+(\/.*)?$/.exec(req.url ?? "");
	if (match) return match[1] || "/";
	return req.url || "/";
}

function portOk(port: number | null): port is number {
	return port !== null && Number.isInteger(port) && port > 0 && port <= 65535;
}

const server = http.createServer((req, res) => {
	const port = targetPort(req);
	if (!portOk(port)) {
		res.writeHead(400, { "content-type": "text/plain" }).end("name a port: p<port>.localhost\n");
		return;
	}
	const headers = { ...req.headers, host: `localhost:${port}` };
	delete headers["accept-encoding"];
	const upstream = http.request(
		{ host: APP, port, method: req.method, path: pathFor(req), headers },
		(response) => {
			res.writeHead(response.statusCode ?? 502, response.headers);
			response.pipe(res);
		},
	);
	upstream.on("error", () => {
		if (!res.headersSent) res.writeHead(502);
		res.end(`sandbox service on port ${port} is not reachable\n`);
	});
	req.pipe(upstream);
});

server.on("upgrade", (req, socket, head) => {
	const port = targetPort(req);
	if (!portOk(port)) {
		socket.destroy();
		return;
	}
	const upstream = net.connect(port, APP, () => {
		const lines = [
			`${req.method} ${pathFor(req)} HTTP/1.1`,
			...Object.entries(req.headers)
				.filter(([key]) => key.toLowerCase() !== "host")
				.map(([key, value]) =>
					Array.isArray(value) ? `${key}: ${value.join(", ")}` : `${key}: ${value}`,
				),
			`Host: localhost:${port}`,
			"",
			"",
		];
		upstream.write(lines.join("\r\n"));
		if (head.length > 0) upstream.write(head);
		socket.pipe(upstream);
		upstream.pipe(socket);
	});
	upstream.on("error", () => socket.destroy());
	socket.on("error", () => upstream.destroy());
});

server.listen(PORT, "0.0.0.0", () => {
	console.log(`sandbox ingress listening on :${PORT} for ${APP}`);
});
