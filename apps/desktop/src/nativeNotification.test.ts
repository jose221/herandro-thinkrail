import { expect, test } from "bun:test";
import { nativeNotificationOptions } from "./nativeNotification";

test("never presents a banner while ThinkRail is the active macOS app", () => {
	expect(nativeNotificationOptions({ title: "Done", body: "Build finished" })).toEqual({
		title: "Done",
		body: "Build finished",
		showWhenFocused: false,
	});
});

test("forwards the optional subtitle and silent flag only when given", () => {
	expect(
		nativeNotificationOptions({
			title: "Needs input",
			subtitle: "workspace-1",
			body: "Approve the plan",
			silent: true,
		}),
	).toEqual({
		title: "Needs input",
		subtitle: "workspace-1",
		body: "Approve the plan",
		silent: true,
		showWhenFocused: false,
	});
});

test("allows explicit showWhenFocused override for test and opt-in notifications", () => {
	expect(
		nativeNotificationOptions({
			title: "Test",
			body: "Ping",
			showWhenFocused: true,
		}),
	).toEqual({
		title: "Test",
		body: "Ping",
		showWhenFocused: true,
	});
});
