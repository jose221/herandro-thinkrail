import { describe, expect, test } from "bun:test";
import { extractDotnetToolTfmMajor, listLspCatalog, parseDotnetSdkMajors } from "./catalog";

describe("listLspCatalog", () => {
	test("includes C# / .NET entry backed by dotnet tool installer", () => {
		const catalog = listLspCatalog(new Set());
		const csharp = catalog.find((item) => item.id === "csharp");
		expect(csharp).toBeDefined();
		expect(csharp?.binary).toBe("csharp-ls");
		expect(csharp?.installerKind).toBe("dotnet");
		expect(csharp?.extensions).toContain(".cs");
		expect(csharp?.extensions).toContain(".csproj");
	});
});

describe("dotnet SDK & NuGet TFM helpers", () => {
	test("parses installed SDK major versions sorted ascending", () => {
		const raw = [
			"6.0.425 [/usr/local/share/dotnet/sdk]",
			"10.0.102 [/usr/local/share/dotnet/sdk]",
			"8.0.401 [/usr/local/share/dotnet/sdk]",
			"10.0.200 [/usr/local/share/dotnet/sdk]",
		].join("\n");
		expect(parseDotnetSdkMajors(raw)).toEqual([6, 8, 10]);
	});

	test("extracts target framework major from DotnetToolSettings.xml entry", () => {
		expect(
			extractDotnetToolTfmMajor([
				{ fullName: "csharp-ls.nuspec" },
				{ fullName: "tools/net10.0/any/DotnetToolSettings.xml" },
			]),
		).toBe(10);
		expect(
			extractDotnetToolTfmMajor([{ fullName: "tools/net11.0/any/DotnetToolSettings.xml" }]),
		).toBe(11);
		expect(extractDotnetToolTfmMajor([{ fullName: "README.md" }])).toBeNull();
	});
});
