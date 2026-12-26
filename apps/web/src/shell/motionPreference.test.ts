import { describe, expect, test } from "bun:test";
import {
	applyMotionPreference,
	MOTION_EASING,
	parseMotionDurationMs,
	parseMotionEnabled,
	parseMotionStyle,
} from "./motionPreference";

function createFakeRoot() {
	const props = new Map<string, string>();
	const dataset: DOMStringMap = {};
	return {
		dataset,
		props,
		style: {
			setProperty(name: string, value: string) {
				props.set(name, value);
			},
			removeProperty(name: string) {
				props.delete(name);
				return "";
			},
		},
	};
}

describe("motionPreference", () => {
	test("parses valid values and falls back to defaults for malformed input", () => {
		expect(parseMotionEnabled("false")).toBe(false);
		expect(parseMotionEnabled("true")).toBe(true);
		expect(parseMotionEnabled("nope")).toBe(true);

		expect(parseMotionStyle("spring")).toBe("spring");
		expect(parseMotionStyle("minimal")).toBe("minimal");
		expect(parseMotionStyle("bogus")).toBe("smooth");

		expect(parseMotionDurationMs("240")).toBe(240);
		expect(parseMotionDurationMs("10")).toBe(80);
		expect(parseMotionDurationMs("999")).toBe(500);
		expect(parseMotionDurationMs("")).toBe(180);
	});

	test("applyMotionPreference sets dataset and CSS variables for active and disabled states", () => {
		const root = createFakeRoot();
		applyMotionPreference({ enabled: true, style: "spring", durationMs: 220 }, root);
		expect(root.dataset.motion).toBe("spring");
		expect(root.props.get("--motion-duration")).toBe("220ms");
		expect(root.props.get("--motion-duration-fast")).toBe("143ms");
		expect(root.props.get("--motion-ease")).toBe(MOTION_EASING.spring);
		expect(root.props.get("--transition-normal")).toBe(`220ms ${MOTION_EASING.spring}`);

		applyMotionPreference({ enabled: false, style: "spring", durationMs: 220 }, root);
		expect(root.dataset.motion).toBe("off");
		expect(root.props.get("--motion-duration")).toBe("0ms");
		expect(root.props.get("--motion-duration-fast")).toBe("0ms");
		expect(root.props.get("--transition-fast")).toBe("0ms linear");
	});
});
