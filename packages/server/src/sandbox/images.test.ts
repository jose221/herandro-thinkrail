import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { SANDBOX_IMAGE_DEFINITIONS } from "./images";

function source(path: string): string {
	return readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8");
}

test("embedded sandbox images stay in step with the sandbox sources", () => {
	expect(SANDBOX_IMAGE_DEFINITIONS["thinkrail/sandbox-base:4"]?.dockerfile).toBe(
		source("sandbox/Dockerfile"),
	);
	const proxy = SANDBOX_IMAGE_DEFINITIONS["thinkrail-sandbox-proxy:2"];
	expect(proxy?.dockerfile).toBe(source("sandbox/proxy.Dockerfile"));
	expect(proxy?.files["proxy.ts"]).toBe(source("sandbox/proxy.ts"));
	const ingress = SANDBOX_IMAGE_DEFINITIONS["thinkrail-sandbox-ingress:2"];
	expect(ingress?.dockerfile).toBe(source("sandbox/ingress.Dockerfile"));
	expect(ingress?.files["ingress.ts"]).toBe(source("sandbox/ingress.ts"));
	const tcp = SANDBOX_IMAGE_DEFINITIONS["thinkrail-sandbox-tcp:1"];
	expect(tcp?.dockerfile).toBe(source("sandbox/tcp.Dockerfile"));
	expect(tcp?.files["tcp.ts"]).toBe(source("sandbox/tcp.ts"));
	const browser = SANDBOX_IMAGE_DEFINITIONS["thinkrail-sandbox-browser:1"];
	expect(browser?.dockerfile).toBe(source("sandbox/browser.Dockerfile"));
	expect(browser?.files["browser-entry.sh"]).toBe(source("sandbox/browser-entry.sh"));
});
