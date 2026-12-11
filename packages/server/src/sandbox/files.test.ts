import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCodingTools } from "@earendil-works/pi-coding-agent";
import { sandboxFileOperations } from "./files";

test("file tools read and write only inside the workspace", async () => {
	const root = mkdtempSync(join(tmpdir(), "tr-sandbox-files-"));
	try {
		const ops = sandboxFileOperations(root);
		await ops.write.writeFile(join(root, "a.txt"), "hello");
		expect(await ops.read.readFile(join(root, "a.txt"))).toEqual(Buffer.from("hello"));
		await ops.write.mkdir(join(root, "nested"));
		await ops.write.writeFile(join(root, "nested", "b.txt"), "world");
		expect(await ops.ls.readdir(join(root, "nested"))).toEqual(["b.txt"]);
		expect(await ops.find.glob("**/*.txt", root, { ignore: [], limit: 10 })).toEqual([
			"a.txt",
			"nested/b.txt",
		]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("file tools refuse a path outside the workspace", async () => {
	const root = mkdtempSync(join(tmpdir(), "tr-sandbox-files-"));
	try {
		const ops = sandboxFileOperations(root);
		writeFileSync(join(root, "inside.txt"), "inside");
		await expect(ops.read.readFile(join(root, "..", "outside.txt"))).rejects.toThrow();
		await expect(ops.write.writeFile("/tmp/outside.txt", "no")).rejects.toThrow();
		await expect(ops.grep.isDirectory("/tmp")).rejects.toThrow();
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("file tools refuse a symlink that points outside the workspace", async () => {
	const root = mkdtempSync(join(tmpdir(), "tr-sandbox-files-"));
	try {
		const ops = sandboxFileOperations(root);
		symlinkSync("/tmp", join(root, "escape"));
		await expect(ops.read.readFile(join(root, "escape", "outside.txt"))).rejects.toThrow();
		await expect(ops.ls.readdir(join(root, "escape"))).rejects.toThrow();
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("pi's coding tools use the guarded file operations", async () => {
	const root = mkdtempSync(join(tmpdir(), "tr-sandbox-files-"));
	try {
		const ops = sandboxFileOperations(root);
		const tools = createCodingTools(root, {
			read: { operations: ops.read },
			write: { operations: ops.write },
			edit: { operations: ops.edit },
			grep: { operations: ops.grep },
			find: { operations: ops.find },
			ls: { operations: ops.ls },
		});
		const write = tools.find((tool) => tool.name === "write");
		const read = tools.find((tool) => tool.name === "read");
		if (!write || !read) throw new Error("missing coding tools");
		await write.execute("write-1", { path: join(root, "agent.txt"), content: "guarded" });
		const result = await read.execute("read-1", { path: join(root, "agent.txt") });
		expect(result.content).toEqual([{ type: "text", text: "guarded" }]);
		await expect(read.execute("read-2", { path: "/etc/hosts" })).rejects.toThrow();
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
