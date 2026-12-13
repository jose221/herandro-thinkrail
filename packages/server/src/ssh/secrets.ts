import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dataDir } from "../persistence";

const SERVICE = "thinkrail-ssh";
const MAX_SECRET_CHARS = 4_096;

export type SecretStoreKind = "keychain" | "secret-service" | "file";

/** Write-mostly store for SSH passwords and passphrases. Values never leave the host process. */
export interface SecretStore {
	readonly kind: SecretStoreKind;
	get(id: string): Promise<string | null>;
	set(id: string, value: string): Promise<void>;
	delete(id: string): Promise<void>;
}

function assertStorable(value: string): void {
	if (value.length === 0 || value.length > MAX_SECRET_CHARS)
		throw new Error("The secret must be between 1 and 4096 characters.");
	if (/[\r\n\0]/.test(value)) throw new Error("The secret cannot contain line breaks.");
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

/** macOS Keychain through `security -i`, so the secret never appears in an argv list. */
export function keychainSecretStore(): SecretStore {
	return {
		kind: "keychain",
		async get(id) {
			const result = await run([
				"security",
				"find-generic-password",
				"-s",
				SERVICE,
				"-a",
				id,
				"-w",
			]);
			return result.code === 0 ? result.out.replace(/\n$/, "") : null;
		},
		async set(id, value) {
			assertStorable(value);
			const line = `add-generic-password -U -s ${SERVICE} -a ${quoteForSecurity(id)} -w ${quoteForSecurity(value)}\n`;
			const result = await run(["security", "-i"], line);
			if (result.code !== 0 || /error|invalid/i.test(result.err))
				throw new Error("The macOS Keychain refused to store the secret.");
		},
		async delete(id) {
			await run(["security", "delete-generic-password", "-s", SERVICE, "-a", id]);
		},
	};
}

/** Linux Secret Service through `secret-tool` (value goes over stdin). */
export function secretServiceStore(): SecretStore {
	return {
		kind: "secret-service",
		async get(id) {
			const result = await run(["secret-tool", "lookup", "service", SERVICE, "account", id]);
			return result.code === 0 && result.out.length > 0 ? result.out.replace(/\n$/, "") : null;
		},
		async set(id, value) {
			assertStorable(value);
			const result = await run(
				["secret-tool", "store", "--label=ThinkRail SSH", "service", SERVICE, "account", id],
				value,
			);
			if (result.code !== 0) throw new Error("The Secret Service refused to store the secret.");
		},
		async delete(id) {
			await run(["secret-tool", "clear", "service", SERVICE, "account", id]);
		},
	};
}

/** Last resort where no OS keychain is available: an owner-only file under the app data directory. */
export function fileSecretStore(path = join(dataDir(), "ssh", "secrets.json")): SecretStore {
	const read = (): Record<string, string> => {
		try {
			const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
			return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
		} catch {
			return {};
		}
	};
	const write = (data: Record<string, string>): void => {
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		writeFileSync(path, JSON.stringify(data), { mode: 0o600 });
		if (existsSync(path)) chmodSync(path, 0o600);
	};
	return {
		kind: "file",
		async get(id) {
			return read()[id] ?? null;
		},
		async set(id, value) {
			assertStorable(value);
			write({ ...read(), [id]: value });
		},
		async delete(id) {
			const data = read();
			delete data[id];
			write(data);
		},
	};
}

export function defaultSecretStore(): SecretStore {
	if (process.platform === "darwin") return keychainSecretStore();
	if (process.platform === "linux" && Bun.which("secret-tool")) return secretServiceStore();
	return fileSecretStore();
}
