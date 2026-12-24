import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeAllIndexDbs } from "./codeIndexDb";
import {
	clearCodeIndex,
	getCodeIndexUsage,
	queryIndexedSymbols,
	queryIndexedTypeMembers,
	reindexWorkspaceFile,
	removeProjectFromCodeIndex,
	runWorkspaceIndex,
} from "./codeIndexer";
import { parseNugetXmlDoc } from "./depIndexers";
import { fallbackCompletions } from "./fallback";

let indexDir = "";
let nugetDir = "";
const workspaces: string[] = [];

function makeWs(name: string): string {
	const dir = mkdtempSync(join(tmpdir(), `tr-ci-${name}-`));
	workspaces.push(dir);
	return dir;
}

beforeEach(() => {
	indexDir = mkdtempSync(join(tmpdir(), "tr-ci-db-"));
	nugetDir = mkdtempSync(join(tmpdir(), "tr-ci-nuget-"));
	process.env.THINKRAIL_CODE_INDEX_DIR = indexDir;
	process.env.NUGET_PACKAGES = nugetDir;
});

afterEach(() => {
	closeAllIndexDbs();
	delete process.env.THINKRAIL_CODE_INDEX_DIR;
	delete process.env.NUGET_PACKAGES;
	rmSync(indexDir, { recursive: true, force: true });
	rmSync(nugetDir, { recursive: true, force: true });
	while (workspaces.length > 0) {
		const d = workspaces.pop();
		if (d) rmSync(d, { recursive: true, force: true });
	}
});

describe("parseNugetXmlDoc", () => {
	test("extracts types, methods, properties, and summaries from NuGet XML docs", () => {
		const xml = `<?xml version="1.0"?>
<doc>
  <members>
    <member name="T:SampleLib.JsonHelper"><summary>Helper for JSON serialization.</summary></member>
    <member name="M:SampleLib.JsonHelper.Serialize(System.Object)"><summary>Serializes an object.</summary></member>
    <member name="P:SampleLib.JsonHelper.DefaultIndent"><summary>Default indentation.</summary></member>
  </members>
</doc>`;
		const parsed = parseNugetXmlDoc(xml, "SampleLib/lib/net8.0/SampleLib.xml");
		expect(parsed.types).toHaveLength(1);
		expect(parsed.types[0]?.name).toBe("JsonHelper");
		expect(parsed.types[0]?.members.map((m) => m.name)).toEqual(["Serialize", "DefaultIndent"]);
		expect(parsed.types[0]?.members[0]?.signature).toContain("Serialize(System.Object)");
		expect(parsed.types[0]?.members[0]?.doc).toContain("Serializes an object.");
		expect(parsed.types[0]?.namespace).toBeDefined();
	});
});

describe("SQLite code & shared library index", () => {
	test("indexes project + NuGet XML docs, supports camelCase lookup, incremental reindex, and deduplicated cleanup", async () => {
		// Fake shared NuGet package with XML doc
		const pkgLibDir = join(nugetDir, "sample.json", "1.0.0", "lib", "net8.0");
		mkdirSync(pkgLibDir, { recursive: true });
		writeFileSync(
			join(pkgLibDir, "Sample.Json.xml"),
			`<doc><members>
				<member name="T:Sample.Json.JDocument"><summary>JSON document.</summary></member>
				<member name="M:Sample.Json.JDocument.ParseValue(System.String)"><summary>Parses a JSON string.</summary></member>
				<member name="P:Sample.Json.JDocument.RootElement"><summary>Root element.</summary></member>
			</members></doc>`,
		);

		const assetsJson = JSON.stringify({
			project: {
				frameworks: {
					"net8.0": {
						dependencies: { "Sample.Json": { target: "Package" } },
					},
				},
			},
			libraries: {
				"Sample.Json/1.0.0": { type: "package", path: "sample.json/1.0.0" },
			},
		});

		const wsA = makeWs("a");
		mkdirSync(join(wsA, "obj"), { recursive: true });
		writeFileSync(join(wsA, "obj", "project.assets.json"), assetsJson);
		writeFileSync(
			join(wsA, "PackageQuoteMapper.cs"),
			`namespace App.Mappers;\npublic class PackageQuoteMapper {\n  public string MapName() => "";\n}`,
		);

		const wsB = makeWs("b");
		mkdirSync(join(wsB, "obj"), { recursive: true });
		writeFileSync(join(wsB, "obj", "project.assets.json"), assetsJson);
		writeFileSync(join(wsB, "Order.cs"), `public class Order { public int Id { get; set; } }`);

		await runWorkspaceIndex(wsA);
		await runWorkspaceIndex(wsB);

		// Shared library DB is deduplicated (1 lib referenced by 2 projects!)
		const usageBoth = getCodeIndexUsage();
		expect(usageBoth.projects).toHaveLength(2);
		expect(usageBoth.libraries).toHaveLength(1);
		expect(usageBoth.libraries[0]?.referencedBy).toBe(2);
		expect(usageBoth.orphanLibrariesCount).toBe(0);

		// CamelCase lookup finds PackageQuoteMapper
		const camelHits = queryIndexedSymbols(wsA, "pqm", 10);
		expect(camelHits.some((h) => h.name === "PackageQuoteMapper")).toBe(true);

		// Library type lookup finds JDocument and its members inside fallbackCompletions
		const docItems = await fallbackCompletions({
			workspaceRoot: wsA,
			languageId: "csharp",
			path: "Consumer.cs",
			text: "var doc = new JDocument();\ndoc.P",
			line: 1,
			character: 5,
		});
		expect(docItems.some((i) => i.label === "ParseValue")).toBe(true);

		// Incremental single-file reindex picks up new property immediately
		writeFileSync(
			join(wsA, "PackageQuoteMapper.cs"),
			`namespace App.Mappers;\npublic class PackageQuoteMapper {\n  public string MapName() => "";\n  public int RetryCount { get; set; }\n}`,
		);
		reindexWorkspaceFile(wsA, "PackageQuoteMapper.cs");
		const updatedMembers = queryIndexedTypeMembers(wsA, "PackageQuoteMapper", {
			path: "Other.cs",
			types: [],
		});
		expect(updatedMembers.some((m) => m.name === "RetryCount")).toBe(true);

		// Removing project A keeps shared library alive because B still references it
		removeProjectFromCodeIndex(wsA);
		const afterRemoveA = getCodeIndexUsage();
		expect(afterRemoveA.projects).toHaveLength(1);
		expect(afterRemoveA.libraries).toHaveLength(1);
		expect(afterRemoveA.libraries[0]?.referencedBy).toBe(1);

		// Removing project B prunes orphan library automatically!
		removeProjectFromCodeIndex(wsB);
		const afterRemoveB = getCodeIndexUsage();
		expect(afterRemoveB.projects).toHaveLength(0);
		expect(afterRemoveB.libraries).toHaveLength(0);
		expect(afterRemoveB.totalBytes).toBe(0);
	});

	test("indexes TypeScript node_modules .d.ts libraries and supports clearCodeIndex('all')", async () => {
		const ws = makeWs("ts");
		mkdirSync(join(ws, "node_modules", "mini-kit"), { recursive: true });
		writeFileSync(
			join(ws, "package.json"),
			JSON.stringify({ dependencies: { "mini-kit": "1.2.3" } }),
		);
		writeFileSync(
			join(ws, "node_modules", "mini-kit", "package.json"),
			JSON.stringify({ name: "mini-kit", version: "1.2.3", types: "index.d.ts" }),
		);
		writeFileSync(
			join(ws, "node_modules", "mini-kit", "index.d.ts"),
			`export class MiniClient {\n\tconnect(): void;\n\tping(): boolean;\n}`,
		);
		writeFileSync(join(ws, "app.ts"), `export class LocalApp { start() {} }`);

		await runWorkspaceIndex(ws);
		const hits = queryIndexedSymbols(ws, "Mini", 20);
		expect(hits.some((h) => h.name === "MiniClient" && h.isExternal)).toBe(true);

		const members = queryIndexedTypeMembers(ws, "MiniClient", { path: "app.ts", types: [] });
		expect(members.map((m) => m.name)).toEqual(expect.arrayContaining(["connect", "ping"]));

		const cleared = clearCodeIndex("all");
		expect(cleared.totalBytes).toBe(0);
		expect(cleared.projects).toHaveLength(0);
		expect(cleared.libraries).toHaveLength(0);
	});
});
