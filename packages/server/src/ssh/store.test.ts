import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let dir = "";
let store: typeof import("./store");
let secrets: typeof import("./secrets");

beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "tr-ssh-"));
	process.env.THINKRAIL_DATA_DIR = dir;
	store = await import("./store");
	secrets = await import("./secrets");
	store.setSecretStoreForTests(secrets.fileSecretStore(join(dir, "ssh", "secrets.json")));
});

afterEach(() => {
	store.setSecretStoreForTests(null);
	delete process.env.THINKRAIL_DATA_DIR;
	rmSync(dir, { recursive: true, force: true });
});

test("saving a password host keeps the secret out of the stored record", async () => {
	const host = await store.saveSshHost({
		alias: "vps",
		host: "203.0.113.9",
		username: "root",
		auth: "password",
		secret: "p4ss-w0rd",
	});
	expect(host.hasSecret).toBe(true);
	expect(JSON.stringify(store.listSshHosts())).not.toContain("p4ss-w0rd");
	expect(await store.secretStore().get(host.id)).toBe("p4ss-w0rd");
	expect(statSync(join(dir, "ssh", "hosts.json")).mode & 0o777).toBe(0o600);
});

test("aliases are unique and validated; auth requirements are enforced", async () => {
	await store.saveSshHost({ alias: "a", host: "h1", username: "u", auth: "agent" });
	await expect(
		store.saveSshHost({ alias: "A", host: "h2", username: "u", auth: "agent" }),
	).rejects.toThrow("already used");
	await expect(
		store.saveSshHost({ alias: "-x", host: "h", username: "u", auth: "agent" }),
	).rejects.toThrow("alias");
	await expect(
		store.saveSshHost({ alias: "p", host: "h", username: "u", auth: "password" }),
	).rejects.toThrow("needs a password");
	await expect(
		store.saveSshHost({ alias: "k", host: "h", username: "u", auth: "key" }),
	).rejects.toThrow("private key path");
	await expect(
		store.saveSshHost({ alias: "o", host: "-oProxyCommand=x", username: "u", auth: "agent" }),
	).rejects.toThrow("host name");
});

test("local ports cannot collide across hosts, and policy defaults to ask", async () => {
	const first = await store.saveSshHost({
		alias: "one",
		host: "h",
		username: "u",
		auth: "agent",
		forwards: [{ localPort: 5434, remoteHost: "127.0.0.1", remotePort: 5432 }],
	});
	expect(first.policy).toBe("ask");
	await expect(
		store.saveSshHost({
			alias: "two",
			host: "h",
			username: "u",
			auth: "agent",
			forwards: [{ localPort: 5434, remoteHost: "127.0.0.1", remotePort: 3306 }],
		}),
	).rejects.toThrow('already used by "one"');
});

test("deleting a host removes its secret; the audit log is bounded and ordered newest first", async () => {
	const host = await store.saveSshHost({
		alias: "gone",
		host: "h",
		username: "u",
		auth: "password",
		secret: "xxxxxxxx",
	});
	await store.deleteSshHost(host.id);
	expect(await store.secretStore().get(host.id)).toBeNull();
	store.appendSshAudit({
		hostId: "1",
		alias: "a",
		action: "exec",
		detail: "first",
		source: "agent",
		outcome: "ok",
	});
	store.appendSshAudit({
		hostId: "1",
		alias: "a",
		action: "exec",
		detail: "second",
		source: "agent",
		outcome: "denied",
	});
	expect(store.listSshAudit(10).map((entry) => entry.detail)).toEqual(["second", "first"]);
	store.clearSshAudit();
	expect(store.listSshAudit(10)).toEqual([]);
});
