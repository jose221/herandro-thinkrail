import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { getAndroidEmulatorManager } from "../android";
import { publishToolReveal } from "./toolReveal";
import { workspaceIdAt } from "./workspaceTools";

const EmptySchema = Type.Object({});
const PerformanceModeSchema = Type.Union([
	Type.Literal("eco"),
	Type.Literal("balanced"),
	Type.Literal("performance"),
]);
const DisplayModeSchema = Type.Union([Type.Literal("embedded"), Type.Literal("native")]);
const AvdSchema = Type.Object({
	avdName: Type.Optional(
		Type.String({
			maxLength: 128,
			description: "Optional AVD name. Omit to use the user's last used AVD.",
		}),
	),
	performanceMode: Type.Optional(PerformanceModeSchema),
	displayMode: Type.Optional(DisplayModeSchema),
});
const SetPerformanceSchema = Type.Object({
	performanceMode: PerformanceModeSchema,
});
const ReversePortSchema = Type.Object({
	port: Type.Integer({ minimum: 1, maximum: 65535 }),
	remotePort: Type.Optional(Type.Integer({ minimum: 1, maximum: 65535 })),
});
const LaunchAppSchema = Type.Object({
	packageName: Type.String({ minLength: 3, maxLength: 256 }),
	activity: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
});
const ListPackagesSchema = Type.Object({
	thirdPartyOnly: Type.Optional(Type.Boolean()),
});
const TapSchema = Type.Object({
	x: Type.Integer({ minimum: 0, maximum: 100_000 }),
	y: Type.Integer({ minimum: 0, maximum: 100_000 }),
});
const TextSchema = Type.Object({ text: Type.String({ minLength: 1, maxLength: 2000 }) });
const SwipeSchema = Type.Object({
	x1: Type.Integer({ minimum: 0, maximum: 100_000 }),
	y1: Type.Integer({ minimum: 0, maximum: 100_000 }),
	x2: Type.Integer({ minimum: 0, maximum: 100_000 }),
	y2: Type.Integer({ minimum: 0, maximum: 100_000 }),
	durationMs: Type.Optional(Type.Integer({ minimum: 50, maximum: 10_000 })),
});
const InstallSchema = Type.Object({
	path: Type.String({ minLength: 1, maxLength: 1000, description: "Workspace-relative APK path." }),
});
const LogsSchema = Type.Object({
	lines: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
});
const KeyeventSchema = Type.Object({
	key: Type.Union([
		Type.Literal("home"),
		Type.Literal("back"),
		Type.Literal("recents"),
		Type.Literal("volume_up"),
		Type.Literal("volume_down"),
		Type.Literal("enter"),
		Type.Literal("backspace"),
	]),
});

function textResult(text: string, details: unknown = null) {
	return {
		content: [{ type: "text" as const, text }],
		details,
	};
}

function jsonResult(value: unknown) {
	return textResult(JSON.stringify(value, null, 2), value);
}

export function androidEmulatorToolsExtension(pi: ExtensionAPI): void {
	const manager = getAndroidEmulatorManager();
	pi.registerTool({
		name: "android_emulator_list_avds",
		label: "List Android AVDs",
		description: "List Android virtual devices already installed on this host. Does not start one.",
		parameters: EmptySchema,
		async execute() {
			const avds = await manager.listAvds();
			return jsonResult(avds);
		},
	});
	pi.registerTool({
		name: "android_emulator_status",
		label: "Android Emulator Status",
		description: "Read Android SDK availability and the ThinkRail-managed emulator state.",
		parameters: EmptySchema,
		async execute() {
			return jsonResult(await manager.status());
		},
	});
	pi.registerTool({
		name: "android_emulator_start",
		label: "Start Android Emulator",
		description:
			"Explicitly start an Android AVD in ThinkRail and reveal the emulator panel. Omit avdName, performanceMode, or displayMode to use the user's last saved configuration.",
		parameters: AvdSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const status = await manager.start(params.avdName, {
				...(params.performanceMode ? { performanceMode: params.performanceMode } : {}),
				...(params.displayMode ? { displayMode: params.displayMode } : {}),
			});
			publishToolReveal({ tool: "emulator", workspaceId: workspaceIdAt(ctx.cwd) });
			return jsonResult(status);
		},
	});
	pi.registerTool({
		name: "android_emulator_stop",
		label: "Stop Android Emulator",
		description: "Stop the Android emulator that ThinkRail started.",
		parameters: EmptySchema,
		async execute() {
			return jsonResult(await manager.stop());
		},
	});
	pi.registerTool({
		name: "android_emulator_details",
		label: "Android Emulator Details",
		description: "Read Android version, model, resolution, and density from the managed emulator.",
		parameters: EmptySchema,
		async execute() {
			return jsonResult(await manager.details());
		},
	});
	pi.registerTool({
		name: "android_emulator_screenshot",
		label: "Android Emulator Screenshot",
		description: "Capture the managed emulator screen as a bounded PNG image.",
		parameters: EmptySchema,
		async execute() {
			const screenshot = await manager.screenshot();
			return {
				content: [
					{
						type: "image" as const,
						mimeType: screenshot.mimeType,
						data: screenshot.data,
					},
					{
						type: "text" as const,
						text: `Android emulator screenshot (${screenshot.width}×${screenshot.height}).`,
					},
				],
				details: { width: screenshot.width, height: screenshot.height },
			};
		},
	});
	pi.registerTool({
		name: "android_emulator_tap",
		label: "Tap Android Emulator",
		description: "Tap a screen coordinate on the managed emulator.",
		parameters: TapSchema,
		async execute(_id, params) {
			await manager.tap(params.x, params.y);
			return textResult(`Tapped (${params.x}, ${params.y}).`);
		},
	});
	pi.registerTool({
		name: "android_emulator_type_text",
		label: "Type Into Android Emulator",
		description: "Type bounded text into the focused control on the managed emulator.",
		parameters: TextSchema,
		async execute(_id, params) {
			await manager.typeText(params.text);
			return textResult("Text entered.");
		},
	});
	pi.registerTool({
		name: "android_emulator_swipe",
		label: "Swipe Android Emulator",
		description: "Swipe between screen coordinates on the managed emulator.",
		parameters: SwipeSchema,
		async execute(_id, params) {
			await manager.swipe(params.x1, params.y1, params.x2, params.y2, params.durationMs);
			return textResult("Swipe completed.");
		},
	});
	pi.registerTool({
		name: "android_emulator_install_apk",
		label: "Install Android APK",
		description: "Install a regular APK file from the active workspace onto the managed emulator.",
		parameters: InstallSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			await manager.installApk(ctx.cwd, params.path);
			return textResult("APK installed.");
		},
	});
	pi.registerTool({
		name: "android_emulator_logs",
		label: "Android Emulator Logs",
		description: "Read a bounded number of recent Android logcat lines from the managed emulator.",
		parameters: LogsSchema,
		async execute(_id, params) {
			const logs = await manager.logs(params.lines);
			return textResult(logs.text, { truncated: logs.truncated });
		},
	});
	pi.registerTool({
		name: "android_emulator_keyevent",
		label: "Android Emulator Hardware Key",
		description:
			"Send a hardware navigation/system keyevent (home, back, recents, volume_up, volume_down, enter) to the managed emulator.",
		parameters: KeyeventSchema,
		async execute(_id, params) {
			await manager.keyevent(params.key);
			return textResult(`Sent Android keyevent: ${params.key}.`);
		},
	});
	pi.registerTool({
		name: "android_emulator_set_performance",
		label: "Set Android Emulator Performance Mode",
		description:
			"Switch the emulator performance profile live (eco, balanced, or performance) without restarting.",
		parameters: SetPerformanceSchema,
		async execute(_id, params) {
			return jsonResult(manager.setPerformanceMode(params.performanceMode));
		},
	});
	pi.registerTool({
		name: "android_emulator_reverse",
		label: "Reverse Forward Port to Android Emulator",
		description:
			"Run adb reverse tcp:<port> tcp:<remotePort> on the managed emulator so mobile/WebView apps can reach local dev servers (e.g., Metro 8081, Vite 5173).",
		parameters: ReversePortSchema,
		async execute(_id, params) {
			const remotePort = params.remotePort ?? params.port;
			await manager.reversePort(params.port, remotePort);
			return textResult(`Forwarded emulator port tcp:${params.port} -> host tcp:${remotePort}.`);
		},
	});
	pi.registerTool({
		name: "android_emulator_clear_logs",
		label: "Clear Android Emulator Logs",
		description: "Clear the Android logcat buffer (adb logcat -c) on the managed emulator.",
		parameters: EmptySchema,
		async execute() {
			await manager.clearLogcat();
			return textResult("Cleared Android logcat buffer.");
		},
	});
	pi.registerTool({
		name: "android_emulator_ui_hierarchy",
		label: "Inspect Android UI Hierarchy",
		description:
			"Dump the current screen's UI accessibility XML tree (uiautomator dump) with exact element text, resource-id, and bounds [x1,y1][x2,y2] for accurate tapping.",
		parameters: EmptySchema,
		async execute() {
			const hierarchy = await manager.uiHierarchy();
			return textResult(hierarchy.xml, { truncated: hierarchy.truncated });
		},
	});
	pi.registerTool({
		name: "android_emulator_current_activity",
		label: "Current Android Foreground Activity",
		description:
			"Inspect the currently focused Android packageName and activity on the managed emulator.",
		parameters: EmptySchema,
		async execute() {
			return jsonResult(await manager.currentActivity());
		},
	});
	pi.registerTool({
		name: "android_emulator_launch_app",
		label: "Launch Android App",
		description: "Launch an installed Android app by packageName (and optional activity).",
		parameters: LaunchAppSchema,
		async execute(_id, params) {
			return jsonResult(await manager.launchApp(params.packageName, params.activity));
		},
	});
	pi.registerTool({
		name: "android_emulator_list_packages",
		label: "List Android Packages",
		description:
			"List installed Android package names on the managed emulator (third-party apps by default).",
		parameters: ListPackagesSchema,
		async execute(_id, params) {
			return jsonResult(await manager.listPackages(params.thirdPartyOnly ?? true));
		},
	});
	pi.registerTool({
		name: "android_emulator_stop_app",
		label: "Force Stop Android App",
		description: "Force-stop a running Android app by packageName.",
		parameters: Type.Object({ packageName: Type.String({ minLength: 3, maxLength: 256 }) }),
		async execute(_id, params) {
			return jsonResult(await manager.stopApp(params.packageName));
		},
	});
	pi.registerTool({
		name: "android_emulator_clear_app_data",
		label: "Clear Android App Data",
		description: "Clear an app's cached data and storage (fresh install state) by packageName.",
		parameters: Type.Object({ packageName: Type.String({ minLength: 3, maxLength: 256 }) }),
		async execute(_id, params) {
			return jsonResult(await manager.clearAppData(params.packageName));
		},
	});
	pi.registerTool({
		name: "android_emulator_uninstall_apk",
		label: "Uninstall Android App",
		description: "Uninstall an Android app package from the managed emulator.",
		parameters: Type.Object({ packageName: Type.String({ minLength: 3, maxLength: 256 }) }),
		async execute(_id, params) {
			return jsonResult(await manager.uninstallApp(params.packageName));
		},
	});
	pi.registerTool({
		name: "android_emulator_open_url",
		label: "Open URL / Deep Link on Android",
		description:
			"Open an http(s) URL or custom app deep link (e.g. herandro://...) on the managed Android emulator.",
		parameters: Type.Object({ url: Type.String({ minLength: 4, maxLength: 2048 }) }),
		async execute(_id, params) {
			return jsonResult(await manager.openUrl(params.url));
		},
	});
}
