import { describe, expect, test } from "bun:test";
import { listLspCatalog } from "./catalog";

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
