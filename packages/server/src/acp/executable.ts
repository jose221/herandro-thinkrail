import { accessSync, constants as fsConstants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

/**
 * Resolves a command name or path against the current host PATH (and optional extra dirs),
 * returning an executable regular file path or `null` when unavailable.
 */
export function resolveExecutable(
	command: string,
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
): string | null {
	const windows = platform === "win32";
	const inspect = (candidate: string): string | null => {
		try {
			accessSync(candidate, windows ? fsConstants.F_OK : fsConstants.X_OK);
			if (!statSync(candidate).isFile()) return null;
			return candidate;
		} catch {
			return null;
		}
	};
	if (isAbsolute(command) || command.includes("/") || command.includes("\\")) {
		return inspect(command);
	}
	const extensions = windows
		? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
		: [""];
	const directories = (env.PATH ?? "").split(delimiter);
	for (const entry of directories) {
		const directory = entry.replace(/^"(.*)"$/, "$1");
		if (!directory) continue;
		for (const extension of extensions) {
			const found = inspect(join(directory, `${command}${extension}`));
			if (found) return found;
		}
		if (windows) {
			const found = inspect(join(directory, command));
			if (found) return found;
		}
	}
	return null;
}
