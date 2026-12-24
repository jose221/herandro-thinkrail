import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runWorkspaceIndex } from "./codeIndexer";
import {
	extractSymbolTargetAtPosition,
	resolveSymbolDefinition,
	resolveSymbolHover,
} from "./symbolInfo";

const tempDirs: string[] = [];

function makeWorkspace(): string {
	const dir = mkdtempSync(join(tmpdir(), "tr-symbol-info-"));
	tempDirs.push(dir);
	return dir;
}

afterAll(() => {
	for (const d of tempDirs) {
		try {
			rmSync(d, { recursive: true, force: true });
		} catch {}
	}
});

describe("extractSymbolTargetAtPosition", () => {
	test("extracts mid-chain member and preceding receiver steps", () => {
		const line = "var firstRate = firstRoom?.Rates?.FirstOrDefault();";
		const col = line.indexOf("Rates") + 2;
		const target = extractSymbolTargetAtPosition(line, 0, col);
		expect(target?.symbol).toBe("Rates");
		expect(target?.receiverSteps).toEqual([{ name: "firstRoom", isCall: false }]);
	});

	test("extracts standalone identifier with empty receiver steps", () => {
		const line = "var firstRate = firstRoom?.Rates?.FirstOrDefault();";
		const col = line.indexOf("firstRate") + 3;
		const target = extractSymbolTargetAtPosition(line, 0, col);
		expect(target?.symbol).toBe("firstRate");
		expect(target?.receiverSteps).toEqual([]);
	});
});

describe("resolveSymbolHover & resolveSymbolDefinition", () => {
	test("C#: hovers local variable with inferred type + attributes and resolves member definition", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "HotelQuoteResponse.cs"),
			`namespace Sample.Dtos;

public class HotelResponse
{
    public List<Hotel> Hotels { get; set; }
}
public class Hotel
{
    public string HotelId { get; set; }
    public List<Room> Rooms { get; set; }
}
public class Room
{
    public string RoomId { get; set; }
    public string Name { get; set; }
    public int Capacity { get; set; }
    public List<Rate> Rates { get; set; }
}
public class Rate
{
    public string TaxScheme { get; set; }
    public decimal Total { get; set; }
}`,
		);
		const code = `public class Mapper
{
    public void Map(HotelResponse hotelResponse)
    {
        var firstHotel = hotelResponse?.Hotels?.FirstOrDefault();
        var firstRoom = firstHotel?.Rooms?.FirstOrDefault();
        var firstRate = firstRoom?.Rates?.FirstOrDefault();
        var x = firstRate;
    }
}`;

		await runWorkspaceIndex(ws);

		// Hover local variable `firstRoom` -> shows inferred type Room AND its attributes
		const roomHover = await resolveSymbolHover({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Mapper.cs",
			text: code,
			line: 5,
			character: 14,
		});
		expect(roomHover?.markdown).toContain("Local variable: Room firstRoom");
		expect(roomHover?.markdown).toContain("RoomId");
		expect(roomHover?.markdown).toContain("Capacity");
		expect(roomHover?.markdown).toContain("Rates");
		expect(roomHover?.location?.path).toBe("HotelQuoteResponse.cs");

		// Hover member `Rates` in `firstRoom?.Rates?.FirstOrDefault()` -> shows Room.Rates + Rate members
		const ratesLine = "        var firstRate = firstRoom?.Rates?.FirstOrDefault();";
		const ratesHover = await resolveSymbolHover({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Mapper.cs",
			text: code,
			line: 6,
			character: ratesLine.indexOf("Rates") + 2,
		});
		expect(ratesHover?.markdown).toContain("Property in `Sample.Dtos.Room`");
		expect(ratesHover?.markdown).toContain("TaxScheme");
		expect(ratesHover?.markdown).toContain("Total");
		expect(ratesHover?.location).toMatchObject({ path: "HotelQuoteResponse.cs", line: 17 });

		// Go to definition on `Rates` jumps straight to line 17 in HotelQuoteResponse.cs
		const ratesDef = await resolveSymbolDefinition({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Mapper.cs",
			text: code,
			line: 6,
			character: ratesLine.indexOf("Rates") + 2,
		});
		expect(ratesDef[0]).toMatchObject({ path: "HotelQuoteResponse.cs", line: 17 });

		// Go to definition on local usage `firstRate` (line 7) jumps to its declaration (line 7 = 1-based)
		const usageDef = await resolveSymbolDefinition({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Mapper.cs",
			text: code,
			line: 7,
			character: 18,
		});
		expect(usageDef[0]).toMatchObject({ path: "Mapper.cs", line: 7 });

		// Go to definition on declaration line itself (line 6) jumps to class Rate
		const declDef = await resolveSymbolDefinition({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Mapper.cs",
			text: code,
			line: 6,
			character: 14,
		});
		expect(declDef[0]).toMatchObject({ path: "HotelQuoteResponse.cs", line: 19 });
	});

	test("TypeScript: hovers typed parameter and resolves property definition", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "models.ts"),
			`export interface UserProfile {
	userId: string;
	displayName: string;
	active: boolean;
}`,
		);
		const code = `export function greet(user: UserProfile) {
	return user.displayName;
}`;
		const hover = await resolveSymbolHover({
			workspaceRoot: ws,
			languageId: "typescript",
			path: "greet.ts",
			text: code,
			line: 1,
			character: 9,
		});
		expect(hover?.markdown).toContain("Parameter: UserProfile user");
		expect(hover?.markdown).toContain("displayName");
		expect(hover?.location?.path).toBe("models.ts");

		const def = await resolveSymbolDefinition({
			workspaceRoot: ws,
			languageId: "typescript",
			path: "greet.ts",
			text: code,
			line: 1,
			character: 16,
		});
		expect(def[0]).toMatchObject({ path: "models.ts", line: 3 });
	});
});
