import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tunnelArgs } from "./tunnels";

let dir = "";
let store: typeof import("./store");
let secrets: typeof import("./secrets");
let client: typeof import("./client");

beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "tr-ssh-"));
	process.env.THINKRAIL_DATA_DIR = dir;
	store = await import("./store");
	secrets = await import("./secrets");
	client = await import("./client");
	store.setSecretStoreForTests(secrets.fileSecretStore(join(dir, "ssh", "secrets.json")));
});

afterEach(() => {
	store.setSecretStoreForTests(null);
	delete process.env.THINKRAIL_DATA_DIR;
	rmSync(dir, { recursive: true, force: true });
});

test("a password reaches ssh only through the askpass environment, never argv", async () => {
	const host = await store.saveSshHost({
		alias: "pw",
		host: "h",
		username: "root",
		auth: "password",
		secret: "sup3r-secret",
	});
	const invocation = await client.buildSshInvocation(host, { multiplex: true });
	expect(invocation.argv.join(" ")).not.toContain("sup3r-secret");
	expect(invocation.env.TR_SSH_SECRET).toBe("sup3r-secret");
	expect(invocation.env.SSH_ASKPASS_REQUIRE).toBe("force");
	expect(invocation.argv).toContain("PubkeyAuthentication=no");
	expect(invocation.argv).not.toContain("BatchMode=yes");
});

test("key and agent hosts run non-interactively and never forward the agent", async () => {
	const host = await store.saveSshHost({
		alias: "k",
		host: "h",
		username: "deploy",
		auth: "key",
		identityFile: "~/.ssh/vps",
	});
	const invocation = await client.buildSshInvocation(host);
	expect(invocation.argv).toContain("BatchMode=yes");
	expect(invocation.argv).toContain("ForwardAgent=no");
	expect(invocation.argv).toContain("IdentitiesOnly=yes");
	expect(invocation.env.TR_SSH_SECRET).toBeUndefined();
});

test("a pinned host key switches host-key checking to strict", async () => {
	const host = await store.saveSshHost({ alias: "s", host: "h", username: "u", auth: "agent" });
	expect((await client.buildSshInvocation(host)).argv).toContain(
		"StrictHostKeyChecking=accept-new",
	);
	expect(
		(await client.buildSshInvocation({ ...host, hostKeyFingerprint: "SHA256:abc" })).argv,
	).toContain("StrictHostKeyChecking=yes");
});

test("tunnels bind to loopback only", async () => {
	const host = await store.saveSshHost({
		alias: "t",
		host: "h",
		username: "u",
		auth: "agent",
		socksPort: 1080,
		forwards: [{ localPort: 5434, remoteHost: "127.0.0.1", remotePort: 5432 }],
	});
	const args = tunnelArgs(host);
	expect(args).toContain("127.0.0.1:5434:127.0.0.1:5432");
	expect(args).toContain("127.0.0.1:1080");
	expect(args.slice(-2)).toEqual(["--", "h"]);
});
