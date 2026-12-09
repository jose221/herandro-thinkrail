import { isAbsolute, relative, resolve } from "node:path";
import type { GitBlameLine, GitFileCommit } from "@thinkrail/contracts";
import { gitAsync } from "./gitExec";

function safeRelPath(workspaceRoot: string, relOrAbsPath: string): string | null {
	const root = resolve(workspaceRoot);
	const target = isAbsolute(relOrAbsPath) ? resolve(relOrAbsPath) : resolve(root, relOrAbsPath);
	const rel = relative(root, target);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
	return rel;
}

function formatDateLabel(unixSeconds: number): string {
	if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return "";
	const d = new Date(unixSeconds * 1000);
	const dd = String(d.getDate()).padStart(2, "0");
	const mm = String(d.getMonth() + 1).padStart(2, "0");
	const yy = String(d.getFullYear()).slice(-2);
	return `${dd}/${mm}/${yy}`;
}

export async function gitBlameFile(workspaceRoot: string, path: string): Promise<GitBlameLine[]> {
	const rel = safeRelPath(workspaceRoot, path);
	if (!rel) return [];
	const res = await gitAsync(workspaceRoot, ["blame", "--line-porcelain", "--", rel]);
	if (!res.ok) return [];

	const out: GitBlameLine[] = [];
	let commit = "";
	let shortHash = "";
	let line = 0;
	let author = "";
	let authorTime = 0;
	let summary = "";

	for (const raw of res.out.split(/\r?\n/)) {
		if (raw.startsWith("\t")) {
			if (line > 0) {
				out.push({
					line,
					commit,
					shortHash,
					author,
					authorTime,
					dateLabel: formatDateLabel(authorTime),
					summary,
				});
			}
			continue;
		}
		const parts = raw.split(" ");
		if (parts.length >= 3 && /^[0-9a-f]{40}$/i.test(parts[0] ?? "")) {
			commit = parts[0] ?? "";
			shortHash = commit.slice(0, 8);
			line = Number.parseInt(parts[2] ?? "0", 10) || 0;
			continue;
		}
		if (raw.startsWith("author ")) {
			author = raw.slice("author ".length).trim();
		} else if (raw.startsWith("author-time ")) {
			authorTime = Number.parseInt(raw.slice("author-time ".length).trim(), 10) || 0;
		} else if (raw.startsWith("summary ")) {
			summary = raw.slice("summary ".length).trim();
		}
	}
	return out;
}

export async function gitFileHistory(
	workspaceRoot: string,
	path: string,
	limit = 25,
): Promise<GitFileCommit[]> {
	const rel = safeRelPath(workspaceRoot, path);
	if (!rel) return [];
	const bounded = Math.max(1, Math.min(50, limit));
	const res = await gitAsync(workspaceRoot, [
		"log",
		"--follow",
		"-n",
		String(bounded),
		"--format=%H\t%h\t%an\t%cs\t%s",
		"--name-only",
		"--",
		rel,
	]);
	if (!res.ok) return [];

	const history: GitFileCommit[] = [];
	let current: GitFileCommit | null = null;
	for (const line of res.out.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const cols = line.split("\t");
		if (cols.length === 5 && /^[0-9a-f]{40}$/i.test(cols[0] ?? "")) {
			if (current) history.push(current);
			current = {
				commit: cols[0] ?? "",
				shortHash: cols[1] ?? "",
				author: cols[2] ?? "",
				date: cols[3] ?? "",
				subject: cols[4] ?? "",
				files: [],
			};
		} else if (current) {
			current.files?.push(trimmed);
		}
	}
	if (current) history.push(current);
	return history;
}
