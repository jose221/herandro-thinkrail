import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { semanticFallbackDiagnostics } from "./semanticDiagnostics";

const dirs: string[] = [];

function makeWorkspace(): string {
	const dir = mkdtempSync(join(tmpdir(), "tr-lsp-sem-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	while (dirs.length > 0) {
		const dir = dirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("semanticFallbackDiagnostics", () => {
	test("C#: flags unknown member on chained expression without cascading and suggests close match", async () => {
		const ws = makeWorkspace();
		mkdirSync(join(ws, "Domain"), { recursive: true });
		writeFileSync(
			join(ws, "Domain", "QuoteResponse.cs"),
			`public class QuoteResponse
{
    public Dictionary<int, List<string>> Rooms { get; set; } = new();
    public decimal TotalAmount { get; set; }
}`,
		);
		const mapper = `public class QuoteMapper
{
    public QuoteResponse Map()
    {
        var response = new QuoteResponse();
        response.Rooms.Add(1, list);
        response.r00.ADD();
        return response;
    }
}`;
		const diags = await semanticFallbackDiagnostics({
			workspaceRoot: ws,
			path: "QuoteMapper.cs",
			text: mapper,
		});
		expect(diags).toHaveLength(1);
		expect(diags[0]?.code).toBe("UNKNOWN_MEMBER");
		expect(diags[0]?.startLine).toBe(7);
		expect(diags[0]?.message).toContain("'r00'");
		expect(diags[0]?.message).toContain("'QuoteResponse'");
	});

	test("C#: flags case-mismatch member with Did you mean suggestion", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "Order.cs"),
			`public class Order
{
    public string OrderId { get; set; }
}`,
		);
		const diags = await semanticFallbackDiagnostics({
			workspaceRoot: ws,
			path: "Handler.cs",
			text: `public class Handler {
    public void Run() {
        var order = new Order();
        var x = order.orderId;
    }
}`,
		});
		expect(diags).toHaveLength(1);
		expect(diags[0]?.message).toContain("Did you mean 'OrderId'");
	});

	test("C#: skips types inheriting from unresolved external base classes", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "MyController.cs"),
			`public class MyController : ControllerBase
{
    public string CustomName { get; set; }
}`,
		);
		const diags = await semanticFallbackDiagnostics({
			workspaceRoot: ws,
			path: "Test.cs",
			text: `public class Test {
    public void Run() {
        var ctrl = new MyController();
        ctrl.Ok();
    }
}`,
		});
		expect(diags).toHaveLength(0);
	});

	test("TypeScript: flags unknown property and wrong argument count on single-overload method", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "order.ts"),
			`export class OrderService {
    orderId: string;
    calculate(price: number, qty: number): number {
        return price * qty;
    }
}`,
		);
		const diags = await semanticFallbackDiagnostics({
			workspaceRoot: ws,
			path: "index.ts",
			text: `const svc = new OrderService();
svc.missingField;
svc.calculate(10);`,
		});
		expect(
			diags.some((d) => d.code === "UNKNOWN_MEMBER" && d.message.includes("missingField")),
		).toBe(true);
		expect(
			diags.some(
				(d) => d.code === "WRONG_ARG_COUNT" && d.message.includes("expects 2 argument(s), got 1"),
			),
		).toBe(true);
	});

	test("Python: flags unknown attribute on typed parameter", async () => {
		const ws = makeWorkspace();
		writeFileSync(
			join(ws, "models.py"),
			`class Booking:
    hotel_id: str
    nights: int`,
		);
		const diags = await semanticFallbackDiagnostics({
			workspaceRoot: ws,
			path: "service.py",
			text: `def check(booking: Booking):
    return booking.nighst`,
		});
		expect(diags).toHaveLength(1);
		expect(diags[0]?.code).toBe("UNKNOWN_MEMBER");
		expect(diags[0]?.message).toContain("Did you mean 'nights'");
	});
});
