import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveDocumentLinks } from "./links";

const tempDirs: string[] = [];

function makeWorkspace(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "tr-links-test-"));
	tempDirs.push(root);
	for (const [rel, content] of Object.entries(files)) {
		const abs = join(root, rel);
		mkdirSync(dirname(abs), { recursive: true });
		writeFileSync(abs, content, "utf8");
	}
	return root;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("resolveDocumentLinks", () => {
	test("resolves HTML href/src assets including public/ root paths", () => {
		const root = makeWorkspace({
			"public/styles/app.css": "body {}",
			"web/index.html": "",
			"web/main.js": "console.log(1);",
		});
		const html = [
			'<link rel="stylesheet" href="/styles/app.css?v=1">',
			'<script src="./main.js"></script>',
			'<a href="https://example.com">ext</a>',
		].join("\n");
		const links = resolveDocumentLinks(root, "web/index.html", html);
		expect(links.map((l) => l.targetPath)).toEqual(["public/styles/app.css", "web/main.js"]);
	});

	test("resolves CSS @import and url()", () => {
		const root = makeWorkspace({
			"styles/_vars.scss": "$a: 1;",
			"styles/main.scss": "",
			"public/bg.png": "png",
		});
		const css = '@import "vars";\nbody { background: url("/bg.png"); }';
		const links = resolveDocumentLinks(root, "styles/main.scss", css);
		expect(links.map((l) => l.targetPath)).toEqual(["styles/_vars.scss", "public/bg.png"]);
	});

	test("resolves TS relative imports and tsconfig paths aliases", () => {
		const root = makeWorkspace({
			"app/tsconfig.json": JSON.stringify({
				compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } },
			}),
			"app/src/utils/math.ts": "export const add = (a: number, b: number) => a + b;",
			"app/src/helper.ts": "export const h = 1;",
			"app/src/index.ts": "",
		});
		const code = ['import { add } from "@/utils/math";', 'import { h } from "./helper";'].join(
			"\n",
		);
		const links = resolveDocumentLinks(root, "app/src/index.ts", code);
		expect(links.map((l) => l.targetPath)).toEqual(["app/src/utils/math.ts", "app/src/helper.ts"]);
	});

	test("resolves Python relative and package imports", () => {
		const root = makeWorkspace({
			"pkg/__init__.py": "",
			"pkg/utils.py": "def f(): pass",
			"pkg/sub/main.py": "",
		});
		const py = "from ..utils import f\nimport pkg.utils";
		const links = resolveDocumentLinks(root, "pkg/sub/main.py", py);
		expect(links.map((l) => l.targetPath)).toEqual(["pkg/utils.py", "pkg/utils.py"]);
	});

	test("resolves Go module imports from go.mod", () => {
		const root = makeWorkspace({
			"go.mod": "module example.com/myservice\n",
			"internal/auth/auth.go": "package auth",
			"cmd/main.go": "",
		});
		const go = 'import (\n\t"example.com/myservice/internal/auth"\n\t"fmt"\n)';
		const links = resolveDocumentLinks(root, "cmd/main.go", go);
		expect(links.map((l) => l.targetPath)).toEqual(["internal/auth/auth.go"]);
	});

	test("resolves C# .csproj ProjectReference and using", () => {
		const root = makeWorkspace({
			"src/Core/Core.csproj": "<Project></Project>",
			"src/App/App.csproj": "",
			"src/App/Services/AuthService.cs": "namespace App.Services;",
			"src/App/Program.cs": "",
		});
		const csproj = '<ProjectReference Include="..\\Core\\Core.csproj" />';
		const projLinks = resolveDocumentLinks(root, "src/App/App.csproj", csproj);
		expect(projLinks.map((l) => l.targetPath)).toEqual(["src/Core/Core.csproj"]);

		const cs = "using App.Services.AuthService;";
		const csLinks = resolveDocumentLinks(root, "src/App/Program.cs", cs);
		expect(csLinks.map((l) => l.targetPath)).toEqual(["src/App/Services/AuthService.cs"]);
	});

	test("resolves Rust mod, PHP PSR-4, and C #include", () => {
		const root = makeWorkspace({
			"Cargo.toml": '[package]\nname = "demo"\n',
			"src/db.rs": "pub fn connect() {}",
			"src/main.rs": "",
			"composer.json": JSON.stringify({ autoload: { "psr-4": { "App\\": "app/" } } }),
			"app/Models/User.php": "<?php",
			"app/index.php": "",
			"include/common.h": "#pragma once",
			"src/main.c": "",
		});
		expect(resolveDocumentLinks(root, "src/main.rs", "mod db;").map((l) => l.targetPath)).toEqual([
			"src/db.rs",
		]);
		expect(
			resolveDocumentLinks(root, "app/index.php", "use App\\Models\\User;").map(
				(l) => l.targetPath,
			),
		).toEqual(["app/Models/User.php"]);
		expect(
			resolveDocumentLinks(root, "src/main.c", '#include "common.h"').map((l) => l.targetPath),
		).toEqual(["include/common.h"]);
	});

	test("never resolves paths escaping workspaceRoot", () => {
		const root = makeWorkspace({ "web/index.html": "" });
		const links = resolveDocumentLinks(
			root,
			"web/index.html",
			'<script src="../../../etc/passwd"></script>',
		);
		expect(links).toEqual([]);
	});
});
