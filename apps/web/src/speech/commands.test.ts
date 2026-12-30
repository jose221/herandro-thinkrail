import { expect, test } from "bun:test";
import {
	DEFAULT_VOICE_SMART_CONFIG,
	dropLastSentence,
	matchVoiceCommand,
	needsSemanticCleanup,
} from "./commands";

const enabled = { ...DEFAULT_VOICE_SMART_CONFIG, enabled: true };

test("matchVoiceCommand detects trailing commands with accents and punctuation", () => {
	expect(matchVoiceCommand("Implementa dark mode, ¡enviar ahora!", enabled)).toEqual({
		kind: "send",
		rest: "Implementa dark mode",
	});
	expect(matchVoiceCommand("mándalo.", enabled)).toEqual({
		kind: "send",
		rest: "",
	});
	expect(matchVoiceCommand("Necesito agregar un botón para enviar correo", enabled)).toBeNull();
	expect(matchVoiceCommand("cierra voz", enabled)).toEqual({ kind: "stop", rest: "" });
	expect(matchVoiceCommand("Hola mundo. borra la última frase", enabled)).toEqual({
		kind: "deleteLast",
		rest: "Hola mundo.",
	});
	expect(matchVoiceCommand("limpia todo", enabled)).toEqual({ kind: "clearAll", rest: "" });
});

test("matchVoiceCommand stays disabled when config.enabled is false", () => {
	expect(matchVoiceCommand("enviar ahora", DEFAULT_VOICE_SMART_CONFIG)).toBeNull();
});

test("needsSemanticCleanup only fires when enabled and a hint matches", () => {
	const cleanup = { ...enabled, semanticCleanupEnabled: true };
	expect(
		needsSemanticCleanup("Quiero una mejora visual, mejor dicho, una base de datos", cleanup),
	).toBe(true);
	expect(needsSemanticCleanup("Quiero una base de datos eficiente", cleanup)).toBe(false);
	expect(needsSemanticCleanup("mejor dicho hola", enabled)).toBe(false);
});

test("dropLastSentence removes the trailing sentence cleanly", () => {
	expect(dropLastSentence("Primera frase. Segunda frase")).toBe("Primera frase.");
	expect(dropLastSentence("Solo una frase")).toBe("");
});
