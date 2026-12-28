import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dataDir } from "../persistence";

const SERVICE = "thinkrail-db";
const MAX_SECRET_CHARS = 4_096;

export interface DbSecretStore {
	get(id: string): Promise<string | null>;
	set(id: string, value: string): Promise<void>;
	delete(id: string): Promise<void>;
}

function assertStorable(value: string): void {
	if (value.length === 0 || value.length > MAX_SECRET_CHARS) {
		throw new Error("The database password must be between 1 and 4096 characters.");
	}
	if (/[\r\n\0]/.test(value)) {
		throw new Error("The database password cannot contain line breaks.");
	}
}

async function run(
	argv: string[],
	stdin?: string,
): Promise<{ code: number; out: string; err: string }> {
	const proc = Bun.spawn(argv, {
		stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { code, out, err };
}

function quoteForSecurity(value: string): string {
	return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function keychainStore(): DbSecretStore {
	return {
		async get(id) {
			const res = await run(["security", "find-generic-password", "-s", SERVICE, "-a", id, "-w"]);
			return res.code === 0 ? res.out.replace(/\n$/, "") : null;
		},
		async set(id, value) {
			assertStorable(value);
			const line = `add-generic-password -U -s ${SERVICE} -a ${quoteForSecurity(id)} -w ${quoteForSecurity(value)}\n`;
			const res = await run(["security", "-i"], line);
			if (res.code !== 0 || /error|invalid/i.test(res.err)) {
				throw new Error("The macOS Keychain refused to store the database password.");
			}
		},
		async delete(id) {
			await run(["security", "delete-generic-password", "-s", SERVICE, "-a", id]);
		},
	};
}

function secretServiceStore(): DbSecretStore {
	return {
		async get(id) {
			const res = await run(["secret-tool", "lookup", "service", SERVICE, "account", id]);
			return res.code === 0 && res.out.length > 0 ? res.out.replace(/\n$/, "") : null;
		},
		async set(id, value) {
			assertStorable(value);
			const res = await run(
				["secret-tool", "store", "--label=ThinkRail Database", "service", SERVICE, "account", id],
				value,
			);
			if (res.code !== 0) {
				throw new Error("The Secret Service refused to store the database password.");
			}
		},
		async delete(id) {
			await run(["secret-tool", "clear", "service", SERVICE, "account", id]);
		},
	};
}

export function fileDbSecretStore(
	path = join(dataDir(), "database", "secrets.json"),
): DbSecretStore {
	const readAll = (): Record<string, string> => {
		if (!existsSync(path)) return {};
		try {
			const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
			return parsed as Record<string, string>;
		} catch {
			return {};
		}
	};
	const writeAll = (records: Record<string, string>) => {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, JSON.stringify(records, null, 2), { mode: 0o600 });
		chmodSync(path, 0o600);
	};
	return {
		async get(id) {
			return readAll()[id] ?? null;
		},
		async set(id, value) {
			assertStorable(value);
			const records = readAll();
			records[id] = value;
			writeAll(records);
		},
		async delete(id) {
			const records = readAll();
			if (!(id in records)) return;
			delete records[id];
			writeAll(records);
		},
	};
}

function defaultStore(): DbSecretStore {
	if (process.platform === "darwin" && Bun.which("security")) return keychainStore();
	if (process.platform === "linux" && Bun.which("secret-tool")) return secretServiceStore();
	return fileDbSecretStore();
}

let activeStore: DbSecretStore = defaultStore();

export function dbSecretStore(): DbSecretStore {
	return activeStore;
}

export function setDbSecretStoreForTests(store: DbSecretStore): void {
	activeStore = store;
}
