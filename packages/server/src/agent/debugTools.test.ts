import { expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { debugToolsExtension } from "./debugTools";

test("registers explicit Run & Debug tools for Pi sessions", () => {
	const names: string[] = [];
	const extension = {
		registerTool: (tool: { name: string }) => names.push(tool.name),
	} as unknown as ExtensionAPI;

	debugToolsExtension(extension);

	expect(names).toEqual([
		"debug_state",
		"debug_run",
		"debug_start",
		"debug_config_create",
		"debug_config_update",
		"debug_config_delete",
		"debug_stop",
		"debug_restart",
		"debug_list_breakpoints",
		"debug_add_breakpoint",
		"debug_toggle_breakpoint",
		"debug_remove_breakpoint",
		"debug_continue",
		"debug_pause",
		"debug_step",
		"debug_stack_trace",
		"debug_variables",
		"debug_evaluate",
	]);
});
