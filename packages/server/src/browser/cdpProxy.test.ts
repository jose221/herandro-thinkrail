import { afterEach, expect, test } from "bun:test";
import { browserEngineCdpEndpoint, setSandboxBrowserResolver, stopBrowserEngine } from "./cdp";

afterEach(async () => {
	setSandboxBrowserResolver(null);
	await stopBrowserEngine();
});

test("workspace CDP endpoint proxies Playwright connectOverCDP to the sandbox browser", async () => {
	let nextSession = 0;
	let upstreamSocket: WebSocket | null = null;
	const upstream = Bun.serve<{ id: number }>({
		hostname: "127.0.0.1",
		port: 0,
		fetch(req, srv) {
			if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
				return new Response("not found", { status: 404 });
			}
			return srv.upgrade(req, { data: { id: 0 } })
				? undefined
				: new Response(null, { status: 400 });
		},
		websocket: {
			open(ws) {
				upstreamSocket = ws as unknown as WebSocket;
			},
			message(ws, message) {
				const payload = JSON.parse(String(message)) as {
					id?: number;
					method?: string;
					sessionId?: string;
				};
				if (typeof payload.id !== "number") return;
				let result: Record<string, unknown> = {};
				if (payload.method === "Target.createTarget") result = { targetId: "target-1" };
				else if (payload.method === "Target.attachToTarget") {
					nextSession += 1;
					result = { sessionId: `session-${nextSession}` };
				} else if (payload.method === "Runtime.evaluate") {
					result = {
						result: { type: "string", value: `echo:${payload.sessionId ?? "browser"}` },
					};
				}
				ws.send(JSON.stringify({ id: payload.id, result }));
			},
		},
	});
	const port = upstream.port ?? 0;
	const wsUrl = `ws://127.0.0.1:${port}`;
	setSandboxBrowserResolver((workspaceId) =>
		workspaceId === "w-proxy"
			? async () => ({
					wsUrl,
					rewriteUrl: (url) => url,
					close: async () => {},
				})
			: null,
	);

	const endpoint = await browserEngineCdpEndpoint("w-proxy");
	expect(endpoint.placement).toBe("sandbox");
	const version = (await (await fetch(`${endpoint.httpUrl}/json/version`)).json()) as {
		webSocketDebuggerUrl?: string;
	};
	expect(version.webSocketDebuggerUrl).toBe(endpoint.webSocketDebuggerUrl);
	const list = (await (await fetch(`${endpoint.httpUrl}/json/list`)).json()) as Array<{
		type?: string;
	}>;
	expect(list[0]?.type).toBe("page");

	const client = new WebSocket(endpoint.webSocketDebuggerUrl);
	await new Promise<void>((resolve, reject) => {
		client.onopen = () => resolve();
		client.onerror = () => reject(new Error("CDP proxy WebSocket failed"));
	});
	const answer = await new Promise<{ result?: { result?: { value?: string } } }>((resolve) => {
		client.onmessage = (event) => resolve(JSON.parse(String(event.data)));
		client.send(
			JSON.stringify({
				id: 42,
				method: "Runtime.evaluate",
				params: { expression: "1+1" },
				sessionId: "session-existing",
			}),
		);
	});
	expect(answer.result?.result?.value).toBe("echo:session-existing");
	client.close();
	expect(upstreamSocket).not.toBeNull();
	upstream.stop(true);
});
