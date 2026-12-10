import { describe, expect, test } from "bun:test";
import { sanitizeAssistantProtocol } from "./modelProtocol";

describe("sanitizeAssistantProtocol", () => {
	test("leaves ordinary assistant markdown untouched", () => {
		const text = "## Plan\n\n- uno\n- dos";
		expect(sanitizeAssistantProtocol(text)).toEqual({ text, leaked: false });
	});

	test("removes the Ling template scaffolding and raw tool calls", () => {
		const raw = [
			"<lim_start>assistant",
			"Implemento:",
			"<lim_start>assistant",
			'<tool_call>bash<lim_sep>{"command":"echo hola"}</tool_call>',
			"</tool_call>",
			"</tool_call>",
			"</tool_call>",
			"Listo.",
		].join("\n");
		const result = sanitizeAssistantProtocol(raw);
		expect(result.leaked).toBe(true);
		expect(result.text).not.toContain("lim_start");
		expect(result.text).not.toContain("tool_call");
		expect(result.text).not.toContain("echo hola");
		expect(result.text).toContain("Implemento:");
		expect(result.text).toContain("Listo.");
	});

	test("removes tool results and pipe-delimited special tokens", () => {
		const raw =
			"<|im_start|>assistant\n<tool_result>ok</tool_result>\n<|im_end|>\nRespuesta final.";
		const result = sanitizeAssistantProtocol(raw);
		expect(result.leaked).toBe(true);
		expect(result.text).toBe("Respuesta final.");
	});

	test("does not hide a message that merely mentions a marker", () => {
		const text = "El protocolo usa <tool_call> cuando el modelo llama herramientas.";
		expect(sanitizeAssistantProtocol(text)).toEqual({ text, leaked: false });
	});
});
