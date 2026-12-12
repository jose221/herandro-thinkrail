#!/usr/bin/env bun
/** Loopback-to-environment TCP bridge for a debug adapter. */
import net from "node:net";

const target = process.env.SANDBOX_TCP_TARGET;
const targetPort = Number(process.env.SANDBOX_TCP_TARGET_PORT);
const port = Number(process.env.SANDBOX_TCP_LISTEN_PORT ?? 9000);
if (!target || !Number.isInteger(targetPort))
	throw new Error("SANDBOX_TCP_TARGET and SANDBOX_TCP_TARGET_PORT are required");

net
	.createServer((client) => {
		const upstream = net.connect(targetPort, target);
		client.on("error", () => upstream.destroy());
		upstream.on("error", () => client.destroy());
		client.pipe(upstream);
		upstream.pipe(client);
	})
	.listen(port, "0.0.0.0", () => {
		console.log(`sandbox tcp bridge :${port} -> ${target}:${targetPort}`);
	});
