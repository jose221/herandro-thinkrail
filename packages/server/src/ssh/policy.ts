import { SSH_LIMITS } from "@thinkrail/contracts";

/** Read-only command prefixes the `readonly` policy accepts by default. Matched on token boundaries. */
export const READONLY_PREFIXES: readonly string[] = [
	"docker ps",
	"docker logs",
	"docker inspect",
	"docker stats --no-stream",
	"docker images",
	"docker compose ps",
	"docker compose logs",
	"docker compose config",
	"systemctl status",
	"systemctl is-active",
	"systemctl list-units",
	"journalctl",
	"uptime",
	"hostname",
	"whoami",
	"id",
	"uname",
	"date",
	"pwd",
	"df",
	"du",
	"free",
	"ps",
	"top -bn1",
	"ss",
	"netstat",
	"ip addr",
	"ip a",
	"ip route",
	"ls",
	"cat /etc/os-release",
	"lsb_release",
	"nginx -t",
	"pm2 list",
	"pm2 status",
	"pm2 logs --nostream",
];

/** Filters a read-only command may be piped into. */
const PIPE_FILTERS: ReadonlySet<string> = new Set([
	"head",
	"tail",
	"grep",
	"wc",
	"sort",
	"uniq",
	"cut",
	"tr",
]);

// biome-ignore lint/suspicious/noControlCharactersInRegex: control bytes are exactly what is rejected.
const CONTROL = /[\u0000-\u001f\u007f]/;
const SHELL_META = /[;&<>`$(){}\\!*?[\]~#]/;

export type PolicyVerdict = { ok: true } | { ok: false; reason: string };

function startsWithPrefix(command: string, prefix: string): boolean {
	if (prefix.endsWith("/")) return command.startsWith(prefix);
	return command === prefix || command.startsWith(`${prefix} `);
}

export function validateCommandShape(command: string): PolicyVerdict {
	if (command.trim().length === 0) return { ok: false, reason: "The command is empty." };
	if (command.length > SSH_LIMITS.commandChars)
		return { ok: false, reason: `The command exceeds ${SSH_LIMITS.commandChars} characters.` };
	if (CONTROL.test(command))
		return { ok: false, reason: "The command contains control characters or line breaks." };
	return { ok: true };
}

/** Whether an extra allow-list entry is safe to store: a plain word sequence, no shell syntax. */
export function isSafeAllowEntry(entry: string): boolean {
	const trimmed = entry.trim();
	return (
		trimmed.length > 0 &&
		trimmed.length <= 120 &&
		!CONTROL.test(trimmed) &&
		!SHELL_META.test(trimmed) &&
		!trimmed.includes("|")
	);
}

/**
 * The `readonly` policy: one allow-listed command, optionally piped through harmless filters. Any shell
 * syntax (chaining, redirection, substitution, globbing, escapes) is rejected outright, so an allowed
 * prefix cannot smuggle a second command.
 */
export function checkReadonlyCommand(
	command: string,
	extraPrefixes: readonly string[] = [],
): PolicyVerdict {
	const shape = validateCommandShape(command);
	if (!shape.ok) return shape;
	const trimmed = command.trim().replace(/\s+/g, " ");
	const offending = SHELL_META.exec(trimmed);
	if (offending)
		return {
			ok: false,
			reason: `Shell syntax "${offending[0]}" is not allowed on a read-only host.`,
		};
	if (trimmed.includes(".."))
		return { ok: false, reason: "Path traversal (..) is not allowed on a read-only host." };
	const segments = trimmed.split("|").map((segment) => segment.trim());
	if (segments.some((segment) => segment.length === 0))
		return { ok: false, reason: "Empty pipeline segment." };
	const allowed = [...READONLY_PREFIXES, ...extraPrefixes.filter(isSafeAllowEntry)];
	const head = segments[0] ?? "";
	if (!allowed.some((prefix) => startsWithPrefix(head, prefix)))
		return {
			ok: false,
			reason: `"${head.split(" ").slice(0, 2).join(" ")}" is not on this host's read-only allow-list.`,
		};
	for (const segment of segments.slice(1)) {
		const word = segment.split(" ")[0] ?? "";
		if (!PIPE_FILTERS.has(word))
			return { ok: false, reason: `Piping into "${word}" is not allowed on a read-only host.` };
	}
	return { ok: true };
}
