import { describe, expect, test } from "bun:test";
import type { AntigravityProviderStatus } from "@thinkrail/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { AntigravityProviderSettings } from "./AntigravityProviderCard";

const noop = () => {};

function status(overrides: Partial<AntigravityProviderStatus> = {}): AntigravityProviderStatus {
	return {
		cliInstalled: true,
		cliPath: "/usr/local/bin/agy",
		cliVersion: "1.6.5",
		authenticated: true,
		accountEmail: "dev@example.com",
		accountPlan: "Google OAuth",
		packageInstalled: false,
		packageEnabled: false,
		providerLoaded: false,
		modelCount: 0,
		canOAuth: false,
		...overrides,
	};
}

describe("AntigravityProviderSettings", () => {
	test("renders CLI missing guidance and Recheck button when agy is absent", () => {
		const markup = renderToStaticMarkup(
			<AntigravityProviderSettings
				status={status({ cliInstalled: false, authenticated: false })}
				onChanged={noop}
				onOAuthSignIn={noop}
				loginBusy={false}
			/>,
		);
		expect(markup).toContain('data-testid="antigravity-status-cli-missing"');
		expect(markup).toContain('data-testid="antigravity-recheck"');
		expect(markup).not.toContain('data-testid="antigravity-install"');
	});

	test("renders one-click Install button when agy is present and pi-antigravity is not installed", () => {
		const markup = renderToStaticMarkup(
			<AntigravityProviderSettings
				status={status({ packageInstalled: false, providerLoaded: false })}
				onChanged={noop}
				onOAuthSignIn={noop}
				loginBusy={false}
			/>,
		);
		expect(markup).toContain('data-testid="antigravity-status-ready-to-install"');
		expect(markup).toContain('data-testid="antigravity-install"');
		expect(markup).toContain("dev@example.com");
		expect(markup).toContain("1.6.5");
	});

	test("renders Google OAuth Sign in button when provider is loaded but signed out", () => {
		const signedOut: AntigravityProviderStatus = {
			cliInstalled: true,
			cliPath: "/usr/local/bin/agy",
			cliVersion: "1.6.5",
			authenticated: false,
			packageInstalled: true,
			packageEnabled: true,
			packageVersion: "0.18.0",
			providerLoaded: true,
			modelCount: 0,
			canOAuth: true,
		};
		const markup = renderToStaticMarkup(
			<AntigravityProviderSettings
				status={signedOut}
				onChanged={noop}
				onOAuthSignIn={noop}
				loginBusy={false}
			/>,
		);
		expect(markup).toContain('data-testid="antigravity-status-needs-oauth"');
		expect(markup).toContain('data-testid="antigravity-signin"');
		expect(markup).toContain('data-testid="antigravity-uninstall"');
	});

	test("renders connected state with model count, Refresh, Re-authenticate, Sign out, and Uninstall", () => {
		const markup = renderToStaticMarkup(
			<AntigravityProviderSettings
				status={status({
					packageInstalled: true,
					packageEnabled: true,
					packageVersion: "0.18.0",
					providerLoaded: true,
					modelCount: 5,
					canOAuth: true,
				})}
				onChanged={noop}
				onOAuthSignIn={noop}
				loginBusy={false}
			/>,
		);
		expect(markup).toContain('data-testid="antigravity-status-connected"');
		expect(markup).toContain("5 models ready");
		expect(markup).toContain('data-testid="antigravity-refresh"');
		expect(markup).toContain('data-testid="antigravity-reauth"');
		expect(markup).toContain('data-testid="antigravity-signout"');
		expect(markup).toContain('data-testid="antigravity-uninstall"');
	});

	test("renders as a native provider list row when asRow is enabled", () => {
		const markup = renderToStaticMarkup(
			<AntigravityProviderSettings
				asRow
				status={status({
					packageInstalled: true,
					packageEnabled: true,
					providerLoaded: true,
					modelCount: 8,
					canOAuth: true,
				})}
				onChanged={noop}
				onOAuthSignIn={noop}
				loginBusy={false}
			/>,
		);
		expect(markup.startsWith("<li")).toBe(true);
		expect(markup).toContain('data-provider="antigravity"');
		expect(markup).toContain('data-configured="true"');
	});
});
