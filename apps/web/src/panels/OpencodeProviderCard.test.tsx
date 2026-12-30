import { describe, expect, test } from "bun:test";
import type { OpencodeProviderStatus } from "@thinkrail/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { OpencodeProviderSettings } from "./OpencodeProviderCard";

const noop = () => {};

function status(overrides: Partial<OpencodeProviderStatus> = {}): OpencodeProviderStatus {
	return {
		cliInstalled: true,
		cliPath: "/Users/dev/.opencode/bin/opencode",
		cliVersion: "v2.6.4",
		authEntryCount: 1,
		cliModelCount: 12,
		packageInstalled: false,
		packageEnabled: false,
		providerLoaded: false,
		modelCount: 0,
		...overrides,
	};
}

describe("OpencodeProviderSettings", () => {
	test("renders CLI missing guidance and Recheck button when opencode is absent", () => {
		const markup = renderToStaticMarkup(
			<OpencodeProviderSettings
				status={status({ cliInstalled: false, authEntryCount: 0, cliModelCount: 0 })}
				onChanged={noop}
			/>,
		);
		expect(markup).toContain('data-testid="opencode-status-cli-missing"');
		expect(markup).toContain('data-testid="opencode-recheck"');
		expect(markup).not.toContain('data-testid="opencode-install"');
	});

	test("renders one-click Install button and model count when opencode is detected", () => {
		const markup = renderToStaticMarkup(
			<OpencodeProviderSettings status={status()} onChanged={noop} />,
		);
		expect(markup).toContain('data-testid="opencode-status-ready-to-install"');
		expect(markup).toContain("12 models available");
		expect(markup).toContain('data-testid="opencode-install"');
		expect(markup).toContain("v2.6.4");
	});

	test("renders connected state with model count, Refresh, and Uninstall", () => {
		const markup = renderToStaticMarkup(
			<OpencodeProviderSettings
				status={status({
					packageInstalled: true,
					packageEnabled: true,
					packageVersion: "1.6.0",
					providerLoaded: true,
					modelCount: 10,
				})}
				onChanged={noop}
			/>,
		);
		expect(markup).toContain('data-testid="opencode-status-connected"');
		expect(markup).toContain("10 models ready");
		expect(markup).toContain('data-testid="opencode-refresh"');
		expect(markup).toContain('data-testid="opencode-uninstall"');
		expect(markup).toContain("1.6.0");
	});

	test("renders as a native provider list row when asRow is enabled", () => {
		const markup = renderToStaticMarkup(
			<OpencodeProviderSettings
				asRow
				status={status({
					packageInstalled: true,
					packageEnabled: true,
					providerLoaded: true,
					modelCount: 10,
				})}
				onChanged={noop}
			/>,
		);
		expect(markup.startsWith("<li")).toBe(true);
		expect(markup).toContain('data-provider="opencode-cli"');
		expect(markup).toContain('data-configured="true"');
	});
});
