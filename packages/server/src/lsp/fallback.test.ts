import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fallbackCompletions, matchScore, parseCompletionContext } from "./fallback";

const dirs: string[] = [];

function makeWorkspace(): string {
	const dir = mkdtempSync(join(tmpdir(), "tr-lsp-smart-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	while (dirs.length > 0) {
		const dir = dirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("parseCompletionContext", () => {
	test("detects member access across dot, optional chaining, arrow, and scope operators", () => {
		expect(parseCompletionContext("response.R", 0, 10)).toMatchObject({
			mode: "member",
			receiverChain: ["response"],
			separator: ".",
			prefix: "R",
		});
		expect(parseCompletionContext("this.service?.find", 0, 18)).toMatchObject({
			mode: "member",
			receiverChain: ["this", "service"],
			separator: "?.",
			prefix: "find",
		});
		expect(parseCompletionContext("$this->orderRepo->get", 0, 21)).toMatchObject({
			mode: "member",
			receiverChain: ["this", "orderRepo"],
			separator: "->",
			prefix: "get",
		});
		expect(parseCompletionContext("OrderService::new", 0, 17)).toMatchObject({
			mode: "member",
			receiverChain: ["OrderService"],
			separator: "::",
			prefix: "new",
		});
		expect(parseCompletionContext("new OrderResponse().R", 0, 21)).toMatchObject({
			mode: "member",
			newType: "OrderResponse",
			separator: ".",
			prefix: "R",
		});
	});
});

describe("matchScore", () => {
	test("ranks exact prefix ahead of case-insensitive, camelCase initials, and substring", () => {
		expect(matchScore("Rooms", "R")).toBe(0);
		expect(matchScore("rooms", "R")).toBe(1);
		expect(matchScore("OrderQuoteMapper", "oqm")).toBe(2);
		expect(matchScore("get_room_id", "room")).toBe(3);
		expect(matchScore("something", "thi")).toBe(4);
		expect(matchScore("something", "zzz")).toBeNull();
	});
});

describe("dynamic multi-language completion", () => {
	test("C#: resolves cross-file class properties, inheritance, partials, foreach, and out var", async () => {
		const ws = makeWorkspace();
		mkdirSync(join(ws, "Domain"), { recursive: true });
		mkdirSync(join(ws, "Application"), { recursive: true });

		writeFileSync(
			join(ws, "Domain", "BaseResponse.cs"),
			`public class BaseResponse
{
    public string RequestId { get; set; }
    public bool IsSuccess { get; set; }
}`,
		);
		writeFileSync(
			join(ws, "Domain", "QuoteResponse.cs"),
			`public partial class QuoteResponse : BaseResponse
{
    public Dictionary<int, List<RateItem>> Rooms { get; set; } = new();
    public RateSummary Rate { get; set; }
}`,
		);
		writeFileSync(
			join(ws, "Domain", "QuoteResponse.Extra.cs"),
			`public partial class QuoteResponse
{
    public string ResultCode { get; set; }
}`,
		);
		writeFileSync(
			join(ws, "Domain", "RateItem.cs"),
			`public class RateItem
{
    public string RoomId { get; set; }
    public decimal TotalAmount { get; set; }
}`,
		);
		writeFileSync(
			join(ws, "Application", "Application.csproj"),
			`<Project><ItemGroup><PackageReference Include="FluentValidation" Version="11.0.0" /></ItemGroup></Project>`,
		);

		const mapperCode = `public class QuoteMapper
{
    public QuoteResponse Map(
        List<RateItem> items)
    {
        var response = new QuoteResponse();
        foreach (var item in items)
        {
            var id = item.RoomId;
        }
        if (response.Rooms.TryGetValue(1, out var existingRates))
        {
        }
        response.R
    }
}`;
		const items = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Application/QuoteMapper.cs",
			text: mapperCode,
			line: 13,
			character: 18,
		});
		const labels = items.map((i) => i.label);
		expect(labels).toContain("Rooms");
		expect(labels).toContain("Rate");
		expect(labels).toContain("ResultCode");
		expect(labels).toContain("RequestId");
		// Direct member ranked ahead of inherited member
		expect(labels.indexOf("Rooms")).toBeLessThan(labels.indexOf("RequestId"));

		// Verify foreach generic element inference (`item.` -> `RoomId`, `TotalAmount`)
		const foreachCode = `public class QuoteMapper
{
    public void Run(List<RateItem> items)
    {
        foreach (var item in items)
        {
            item.
        }
    }
}`;
		const foreachItems = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Application/QuoteMapper.cs",
			text: foreachCode,
			line: 6,
			character: 17,
		});
		expect(foreachItems.map((i) => i.label)).toEqual(
			expect.arrayContaining(["RoomId", "TotalAmount"]),
		);

		// Verify subdirectory csproj manifest detection
		const depItems = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Application/QuoteMapper.cs",
			text: "FluentV",
			line: 0,
			character: 7,
		});
		expect(depItems.some((i) => i.label === "FluentValidation")).toBe(true);
	});

	test("C#: falls back to observed member usages when type definition is external", async () => {
		const ws = makeWorkspace();
		const code = `public void Demo()
{
    var response = BuildExternal();
    response.Rooms.Add(1, list);
    response.RateTotal = 10;
    response.R
}`;
		const items = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Demo.cs",
			text: code,
			line: 5,
			character: 14,
		});
		expect(items.map((i) => i.label)).toEqual(expect.arrayContaining(["Rooms", "RateTotal"]));
	});

	test("TypeScript: resolves chained member access and camelCase workspace symbols", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "order.ts"),
			`export interface OrderSummary {
    orderId: string;
    totalPrice: number;
}
export class OrderService {
    summary: OrderSummary;
    findById(id: string): OrderSummary { return this.summary; }
}`,
		);
		const caller = `import { OrderService } from "./order";
const service = new OrderService();
service.summary.t`;
		const chained = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "typescript",
			path: "controller.ts",
			text: caller,
			line: 2,
			character: 17,
		});
		expect(chained.some((i) => i.label === "totalPrice")).toBe(true);

		const camel = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "typescript",
			path: "controller.ts",
			text: "os",
			line: 0,
			character: 2,
		});
		expect(camel.some((i) => i.label === "OrderService")).toBe(true);
	});

	test("Python: resolves typed parameter attributes and self members", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "models.py"),
			`class BookingRequest:
    hotel_id: str
    guest_count: int
    def validate(self) -> bool:
        return True`,
		);
		const code = `def process_booking(req: BookingRequest):
    req.g`;
		const items = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "python",
			path: "service.py",
			text: code,
			line: 1,
			character: 9,
		});
		expect(items.some((i) => i.label === "guest_count")).toBe(true);
	});

	test("Go: merges struct fields and receiver methods across files", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "service.go"),
			`package app
type OrderService struct {
    RepoName string
}`,
		);
		writeFileSync(
			join(ws, "service_actions.go"),
			`package app
func (s *OrderService) CancelOrder(id string) error {
    return nil
}`,
		);
		const code = `package app
func run() {
    svc := &OrderService{}
    svc.C
}`;
		const items = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "go",
			path: "main.go",
			text: code,
			line: 3,
			character: 9,
		});
		expect(items.some((i) => i.label === "CancelOrder")).toBe(true);
	});

	test("Rust: resolves impl block methods via :: and instance .", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "order.rs"),
			`pub struct OrderClient {
    pub endpoint: String,
}
impl OrderClient {
    pub fn connect(url: &str) -> Self { todo!() }
    pub fn fetch_all(&self) -> Vec<String> { vec![] }
}`,
		);
		const staticItems = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "rust",
			path: "main.rs",
			text: "OrderClient::con",
			line: 0,
			character: 16,
		});
		expect(staticItems.some((i) => i.label === "connect")).toBe(true);

		const instanceItems = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "rust",
			path: "main.rs",
			text: 'let client = OrderClient::connect("x");\nclient.fet',
			line: 1,
			character: 10,
		});
		expect(instanceItems.some((i) => i.label === "fetch_all")).toBe(true);
	});

	test("PHP: resolves -> members on new instance", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "Invoice.php"),
			`<?php
class Invoice {
    public string $currency;
    public function totalAmount(): float { return 0; }
}`,
		);
		const items = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "php",
			path: "index.php",
			text: "<?php\n$inv = new Invoice();\n$inv->tot",
			line: 2,
			character: 9,
		});
		expect(items.some((i) => i.label === "totalAmount")).toBe(true);
	});

	test("Kotlin: resolves primary constructor properties on data class", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "Trip.kt"),
			`data class Trip(val originCode: String, val destinationCode: String)`,
		);
		const items = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "kotlin",
			path: "Main.kt",
			text: "fun show(trip: Trip) {\n    trip.dest\n}",
			line: 1,
			character: 13,
		});
		expect(items.some((i) => i.label === "destinationCode")).toBe(true);
	});

	test("C#: unwraps chained FirstOrDefault() calls to infer element type across properties", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "Models.cs"),
			`public class HotelResponse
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
    public List<Rate> Rates { get; set; }
}
public class Rate
{
    public decimal Total { get; set; }
}`,
		);
		const code = `public class Mapper
{
    public void Map(HotelResponse hotelResponse)
    {
        var firstHotel = hotelResponse?.Hotels?.FirstOrDefault();
        var firstRoom = firstHotel?.Rooms?.FirstOrDefault();
        var x = firstRoom?.
    }
}`;
		const items = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Mapper.cs",
			text: code,
			line: 6,
			character: 27,
		});
		expect(items.map((i) => i.label)).toEqual(expect.arrayContaining(["RoomId", "Rates"]));
		const roomId = items.find((i) => i.label === "RoomId");
		expect(roomId?.documentation).toContain("```csharp");
		expect(roomId?.documentation).toContain("Property in `Room`");

		// Inline call unwrapping without intermediate local variable
		const inlineCode = `public class Mapper
{
    public void Map(HotelResponse hotelResponse)
    {
        var x = hotelResponse?.Hotels?.FirstOrDefault()?.
    }
}`;
		const inlineItems = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Mapper.cs",
			text: inlineCode,
			line: 4,
			character: 57,
		});
		expect(inlineItems.map((i) => i.label)).toEqual(expect.arrayContaining(["HotelId", "Rooms"]));

		// Local variable identifier suggestion carries inferred type in detail
		const identCode = `public class Mapper
{
    public void Map(HotelResponse hotelResponse)
    {
        var firstHotel = hotelResponse?.Hotels?.FirstOrDefault();
        var firstRoom = firstHotel?.Rooms?.FirstOrDefault();
        var x = fi
    }
}`;
		const identItems = await fallbackCompletions({
			workspaceRoot: ws,
			languageId: "csharp",
			path: "Mapper.cs",
			text: identCode,
			line: 6,
			character: 18,
		});
		expect(identItems.find((i) => i.label === "firstRoom")?.detail).toContain("Room");
	});
});
