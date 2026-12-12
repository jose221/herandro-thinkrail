import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { completeEditorCode, stopAllLspServers } from "./index";
import { lspSpawnCommand } from "./manager";

const dirs: string[] = [];

function makeWorkspace(): string {
	const dir = mkdtempSync(join(tmpdir(), "thinkrail-lsp-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	stopAllLspServers();
	while (dirs.length > 0) {
		const dir = dirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("lsp sandbox spawn", () => {
	test("runs the server through docker exec in the workspace workdir", () => {
		expect(
			lspSpawnCommand(["node_modules/.bin/tsserver", "--stdio"], "file:///work/tree", {
				container: "tr-sandbox-1",
			}),
		).toEqual([
			"docker",
			"exec",
			"-i",
			"-w",
			"/work/tree",
			"tr-sandbox-1",
			"node_modules/.bin/tsserver",
			"--stdio",
		]);
	});

	test("keeps the host spawn unchanged without a sandbox", () => {
		expect(lspSpawnCommand(["/bin/server"], "file:///work/tree", undefined)).toEqual([
			"/bin/server",
		]);
	});
});

describe("lsp completion & workspace fallback", () => {
	test("suggests Cargo.toml crates and document symbols for Rust", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "Cargo.toml"),
			`[package]\nname = "demo"\n[dependencies]\ntokio = "1.0"\nserde-json = "1.0"\n`,
		);
		const text = "fn process_order() {}\nfn main() {\n    tok\n}";
		const items = await completeEditorCode({
			workspaceRoot: ws,
			path: "src/main.rs",
			text,
			line: 2,
			character: 7,
		});
		expect(items.some((item) => item.label === "tokio")).toBe(true);
	});

	test("suggests requirements.txt packages and Python functions", async () => {
		const ws = makeWorkspace();
		writeFileSync(join(ws, "requirements.txt"), "fastapi>=0.110.0\npydantic==2.6.0\n");
		const text = "def fetch_users():\n    pass\nfast";
		const items = await completeEditorCode({
			workspaceRoot: ws,
			path: "app.py",
			text,
			line: 2,
			character: 4,
		});
		expect(items.some((item) => item.label === "fastapi")).toBe(true);
	});

	test("suggests NuGet packages from csproj for C#", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "App.csproj"),
			`<Project><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3" /></ItemGroup></Project>`,
		);
		const text = "class OrderService {}\nNewt";
		const items = await completeEditorCode({
			workspaceRoot: ws,
			path: "Program.cs",
			text,
			line: 1,
			character: 4,
		});
		expect(items.some((item) => item.label === "Newtonsoft.Json")).toBe(true);
	});
});
