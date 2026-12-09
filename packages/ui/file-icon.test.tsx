import { describe, expect, test } from "bun:test";
import { resolveFileIcon } from "./file-icon";

describe("resolveFileIcon", () => {
	test("maps common source languages and document extensions to semantic kinds", () => {
		expect(resolveFileIcon("src/app.ts")).toEqual({
			kind: "typescript",
			colorClass: "text-feedback-info",
		});
		expect(resolveFileIcon("src/types.d.ts").kind).toBe("typescript");
		expect(resolveFileIcon("src/App.tsx").kind).toBe("typescript-react");
		expect(resolveFileIcon("scripts/run.mjs").kind).toBe("javascript");
		expect(resolveFileIcon("cmd/server/main.go")).toEqual({
			kind: "go",
			colorClass: "text-feedback-info",
		});
		expect(resolveFileIcon("src/lib.rs")).toEqual({
			kind: "rust",
			colorClass: "text-feedback-info",
		});
		expect(resolveFileIcon("scripts/train.py").kind).toBe("python");
		expect(resolveFileIcon("src/Program.cs").kind).toBe("csharp");
		expect(resolveFileIcon("src/Api/Api.csproj").kind).toBe("dotnet");
		expect(resolveFileIcon("App.sln").kind).toBe("dotnet");
		expect(resolveFileIcon("Views/Home.razor").kind).toBe("dotnet");
		expect(resolveFileIcon("public/index.php").kind).toBe("php");
		expect(resolveFileIcon("composer.json").kind).toBe("php");
		expect(resolveFileIcon("notes.txt").kind).toBe("text");
		expect(resolveFileIcon("config.json").kind).toBe("json");
		expect(resolveFileIcon("docs/guide.md").kind).toBe("markdown");
	});

	test("recognizes special filenames regardless of directory or path separator", () => {
		expect(resolveFileIcon("Cargo.toml").kind).toBe("rust");
		expect(resolveFileIcon("services\\api\\go.mod").kind).toBe("go");
		expect(resolveFileIcon("infra/Dockerfile").kind).toBe("docker");
		expect(resolveFileIcon("infra/Dockerfile.prod").kind).toBe("docker");
		expect(resolveFileIcon(".env.local").kind).toBe("env");
		expect(resolveFileIcon(".env.staging").kind).toBe("env");
		expect(resolveFileIcon("packages/ui/SPEC.md").kind).toBe("spec");
		expect(resolveFileIcon("bun.lock").kind).toBe("lock");
	});

	test("falls back cleanly for unknown extensions or extensionless files", () => {
		expect(resolveFileIcon("README")).toEqual({
			kind: "unknown",
			colorClass: "text-text-subtle",
		});
		expect(resolveFileIcon("archive.mystery")).toEqual({
			kind: "unknown",
			colorClass: "text-text-subtle",
		});
	});
});
