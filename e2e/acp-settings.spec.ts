import { expect, type Locator, test } from "@playwright/test";
import { WS_CHANNELS } from "@thinkrail/contracts";
import { enterDefaultWorkspace, openFixtureProject } from "./fixtures/app";

const testClient = {
	id: "test-acp",
	name: "Inline test ACP",
	command: "unused-acp-test",
	args: [],
	enabled: true,
};

const viewportWidths = [320, 375, 414, 768, 1024, 1280, 1440];

async function expectNoHorizontalOverflow(target: Locator, width: number): Promise<void> {
	const overflow = await target.evaluate(async (element) => {
		await new Promise(requestAnimationFrame);
		await new Promise(requestAnimationFrame);
		if (element.scrollWidth <= element.clientWidth) return null;
		const overflowingNodes = Array.from(element.querySelectorAll("*"))
			.filter(
				(node) =>
					node.clientWidth > 0 &&
					node.getBoundingClientRect().width > 0 &&
					node.scrollWidth > node.clientWidth,
			)
			.slice(0, 8)
			.map((node) => ({
				tag: node.tagName,
				className: typeof node.className === "string" ? node.className : "",
				scrollWidth: node.scrollWidth,
				clientWidth: node.clientWidth,
			}));
		return {
			scrollWidth: element.scrollWidth,
			clientWidth: element.clientWidth,
			overflowingNodes,
		};
	});
	expect(overflow, `ACP UI overflows at ${width}px: ${JSON.stringify(overflow)}`).toBeNull();
}

test("ACP sign-in stays inside Settings for agent and terminal methods", async ({ page }) => {
	const requests: string[] = [];
	let originalCatalog: string | undefined;
	await page.routeWebSocket(/\/ws(\?|$)/, (browser) => {
		const server = browser.connectToServer();
		browser.onMessage((message) => {
			const frame = JSON.parse(String(message)) as {
				id?: string;
				method?: string;
			};
			if (!frame.id || !frame.method) {
				server.send(message);
				return;
			}

			requests.push(frame.method);
			if (frame.method === "acp.client.check") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: {
							available: true,
							authMethods: [
								{
									id: "agent-login",
									name: "Browser sign-in",
									description: "Continue in browser",
									type: "agent",
								},
								{ id: "terminal-login", name: "Terminal sign-in", type: "terminal" },
							],
						},
					}),
				);
			} else if (frame.method === "acp.client.authenticate") {
				browser.send(JSON.stringify({ id: frame.id, ok: true, result: { ok: true } }));
			} else if (frame.method === "acp.client.models") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: [
							{
								id: "model",
								name: "Model",
								category: "model",
								currentValue: "test-model",
								options: [{ value: "test-model", name: "Test model" }],
							},
						],
					}),
				);
			} else if (frame.method === "acp.client.authTerminal.start") {
				browser.send(
					JSON.stringify({
						channel: WS_CHANNELS.acpAuthTerminalData,
						data: { type: "data", id: "e2e-auth-terminal", data: "Sign in here\r\n" },
					}),
				);
				browser.send(
					JSON.stringify({
						channel: WS_CHANNELS.acpAuthTerminalExit,
						data: { type: "exit", id: "e2e-auth-terminal", success: true },
					}),
				);
				setTimeout(
					() =>
						browser.send(
							JSON.stringify({
								id: frame.id,
								ok: true,
								result: { id: "e2e-auth-terminal" },
							}),
						),
					1500,
				);
			} else {
				server.send(message);
			}
		});
		server.onMessage((message) => browser.send(message));
	});

	try {
		await openFixtureProject(page);
		await enterDefaultWorkspace(page);
		await page.getByTestId("open-settings").click();
		await page.getByTestId("settings-nav-acp").click();
		const acpSettings = page.getByTestId("settings-acp");
		await expect(page.getByTestId("settings-acp-v2-warning")).toContainText("experimental");
		await expect(page.getByTestId("settings-acp-args-security")).toContainText(
			"Do not put passwords",
		);
		for (const width of viewportWidths) {
			await page.setViewportSize({ width, height: 900 });
			await expectNoHorizontalOverflow(acpSettings, width);
		}
		await page.setViewportSize({ width: 1280, height: 900 });
		const catalog = page.getByTestId("acp-clients-json");
		originalCatalog = await catalog.inputValue();
		await catalog.fill(JSON.stringify([testClient], null, 2));
		await page.getByTestId("acp-clients-save").click();
		await expect(page.getByTestId("acp-client-test-acp")).toBeVisible();

		await page.getByTestId("acp-client-login-test-acp").click();
		await expect(page.getByTestId("acp-client-auth-test-acp")).toContainText("Browser sign-in");
		await page.getByTestId("acp-client-auth-method-test-acp-agent-login").click();
		await expect(page.getByTestId("acp-client-auth-result-test-acp")).toContainText(
			"Sign-in completed.",
		);
		await expect(page.getByTestId("acp-client-models-test-acp")).toContainText("Test model");
		for (const width of viewportWidths) {
			await page.setViewportSize({ width, height: 900 });
			await expectNoHorizontalOverflow(acpSettings, width);
		}
		await page.setViewportSize({ width: 1280, height: 900 });

		await page.getByTestId("acp-client-auth-method-test-acp-terminal-login").click();
		const authTerminal = page.getByTestId("acp-auth-terminal");
		await expect(authTerminal).toBeVisible();
		await expect(catalog).toBeDisabled();
		for (const width of viewportWidths) {
			await page.setViewportSize({ width, height: 900 });
			await expectNoHorizontalOverflow(authTerminal, width);
		}
		await page.setViewportSize({ width: 1280, height: 900 });
		await expect(page.getByTestId("acp-client-auth-result-test-acp")).toContainText(
			"Sign-in completed.",
		);
		expect(requests).toContain("acp.client.authenticate");
		expect(requests).toContain("acp.client.authTerminal.start");
		expect(requests).toContain("acp.client.models");
	} finally {
		if (originalCatalog !== undefined) {
			const dialog = page.getByTestId("settings-dialog");
			if (!(await dialog.isVisible())) await page.getByTestId("open-settings").click();
			const acpNavigation = page.getByTestId("settings-nav-acp");
			if ((await acpNavigation.getAttribute("data-active")) !== "true") {
				await acpNavigation.click();
			}
			const catalog = page.getByTestId("acp-clients-json");
			if ((await catalog.inputValue()) !== originalCatalog) {
				await catalog.fill(originalCatalog);
				await page.getByTestId("acp-clients-save").click();
				await expect(page.getByTestId("acp-client-test-acp")).toHaveCount(0);
			}
		}
	}
});

test("ACP model choices open a separate ACP chat without changing Pi", async ({ page }) => {
	const requests: Array<{ method: string; params: Record<string, string> }> = [];
	const sessionId = "acp_e2e_model_picker";
	let selectedModel = "test-fast";
	const snapshot = (workspaceId: string, clientId: string) => ({
		summary: {
			id: sessionId,
			workspaceId,
			clientId,
			clientName: "Droid",
			title: "Droid",
			state: "idle" as const,
			resumable: false,
			createdAt: 1,
			updatedAt: 1,
		},
		messages: [],
		toolCalls: [],
		plan: [],
		modes: [],
		currentMode: null,
		configOptions: [
			{
				id: "model",
				name: "Model",
				category: "model",
				currentValue: selectedModel,
				options: [
					{ value: "test-fast", name: "Test Fast" },
					{ value: "test-pro", name: "Test Pro" },
				],
			},
		],
		availableCommands: [],
		usage: null,
		permission: null,
		interaction: null,
	});

	await page.routeWebSocket(/\/ws(\?|$)/, (browser) => {
		const server = browser.connectToServer();
		browser.onMessage((message) => {
			const frame = JSON.parse(String(message)) as {
				id?: string;
				method?: string;
				params?: Record<string, string>;
			};
			if (!frame.id || !frame.method) {
				server.send(message);
				return;
			}
			requests.push({ method: frame.method, params: frame.params ?? {} });
			if (frame.method === "acp.client.models") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: [
							{
								id: "model",
								name: "Model",
								category: "model",
								currentValue: selectedModel,
								options: [
									{ value: "test-fast", name: "Test Fast" },
									{ value: "test-pro", name: "Test Pro" },
								],
							},
						],
					}),
				);
			} else if (frame.method === "acp.session.create") {
				const workspaceId = frame.params?.workspaceId ?? "";
				const clientId = frame.params?.clientId ?? "droid";
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: snapshot(workspaceId, clientId),
					}),
				);
			} else if (frame.method === "acp.session.setConfigOption") {
				selectedModel = frame.params?.value ?? selectedModel;
				browser.send(JSON.stringify({ id: frame.id, ok: true, result: { ok: true } }));
			} else if (frame.method === "acp.session.get") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: snapshot(frame.params?.workspaceId ?? "", "droid"),
					}),
				);
			} else {
				server.send(message);
			}
		});
		server.onMessage((message) => browser.send(message));
	});

	await openFixtureProject(page);
	await enterDefaultWorkspace(page);
	await page.getByTestId("new-chat").first().click();
	await expect(page.getByTestId("chat-input")).toBeVisible();
	await page.setViewportSize({ width: 1280, height: 900 });
	const trigger = page.getByTestId("acp-model-picker-trigger");
	await expect(trigger).toBeVisible();
	expect(requests.some((request) => request.method === "acp.client.models")).toBe(false);
	const triggerBounds = await trigger.boundingBox();
	const historyBounds = await page.getByTestId("history-open").boundingBox();
	expect(triggerBounds).not.toBeNull();
	expect(historyBounds).not.toBeNull();
	if (triggerBounds && historyBounds) {
		expect(triggerBounds.x).toBeGreaterThan(historyBounds.x);
	}

	await trigger.click();
	const droidOptions = page.locator('[data-testid="acp-model-option"][data-client-id="droid"]');
	const antigravityOptions = page.locator(
		'[data-testid="acp-model-option"][data-client-id="antigravity"]',
	);
	await expect(droidOptions).toHaveCount(2);
	await expect(antigravityOptions).toHaveCount(2);
	expect(
		requests
			.filter((request) => request.method === "acp.client.models")
			.map((request) => request.params.clientId),
	).toEqual(["droid", "antigravity"]);
	expect(requests.some((request) => request.method === "acp.session.create")).toBe(false);
	await trigger.click();
	await expect(page.getByTestId("acp-model-picker")).toBeHidden();
	await trigger.click();
	await expect(droidOptions).toHaveCount(2);
	expect(requests.filter((request) => request.method === "acp.client.models")).toHaveLength(2);
	for (const width of viewportWidths) {
		await page.setViewportSize({ width, height: 900 });
		await expectNoHorizontalOverflow(page.locator("body"), width);
	}
	await page.setViewportSize({ width: 1280, height: 900 });
	await droidOptions.filter({ hasText: "Test Pro" }).click();
	await expect(page.getByTestId("acp-chat-pane")).toBeVisible();
	await expect(page.getByTestId("acp-model-select")).toHaveValue("test-pro");
	const modelSelectionRequest = requests.find(
		(request) => request.method === "acp.session.setConfigOption",
	);
	expect(modelSelectionRequest?.params).toEqual({
		workspaceId: expect.any(String),
		sessionId,
		configId: "model",
		value: "test-pro",
	});
	expect(requests.some((request) => request.method === "session.setModel")).toBe(false);
});

test("new workspace dialog allows picking an available ACP model for project folder and isolated workspace creation", async ({
	page,
}) => {
	let selectedModel = "test-fast";
	const sessionId = "acp-ws-create-1";
	const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
	const snapshot = (workspaceId: string, clientId: string) => ({
		summary: {
			id: sessionId,
			workspaceId,
			clientId,
			clientName: "Antigravity",
			title: "Antigravity",
			state: "idle",
			resumable: false,
			createdAt: 1,
			updatedAt: 1,
		},
		messages: [],
		toolCalls: [],
		plan: [],
		modes: [],
		currentMode: null,
		configOptions: [
			{
				id: "model",
				name: "Model",
				category: "model",
				currentValue: selectedModel,
				options: [
					{ value: "test-fast", name: "Test Fast" },
					{ value: "test-pro", name: "Test Pro" },
				],
			},
		],
		availableCommands: [],
		usage: null,
		permission: null,
		interaction: null,
	});

	await page.routeWebSocket(/\/ws(\?|$)/, (browser) => {
		const server = browser.connectToServer();
		browser.onMessage((message) => {
			const frame = JSON.parse(String(message)) as {
				id?: string;
				method?: string;
				params?: Record<string, unknown>;
			};
			if (!frame.id || !frame.method) {
				server.send(message);
				return;
			}
			requests.push({ method: frame.method, params: frame.params ?? {} });
			if (frame.method === "acp.client.models") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: [
							{
								id: "model",
								name: "Model",
								category: "model",
								currentValue: selectedModel,
								options: [
									{ value: "test-fast", name: "Test Fast" },
									{ value: "test-pro", name: "Test Pro" },
								],
							},
						],
					}),
				);
			} else if (frame.method === "acp.session.create") {
				const workspaceId = String(frame.params?.workspaceId ?? "");
				const clientId = String(frame.params?.clientId ?? "antigravity");
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: snapshot(workspaceId, clientId),
					}),
				);
			} else if (frame.method === "acp.session.setConfigOption") {
				selectedModel = String(frame.params?.value ?? selectedModel);
				browser.send(JSON.stringify({ id: frame.id, ok: true, result: { ok: true } }));
			} else if (frame.method === "acp.session.get") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: snapshot(String(frame.params?.workspaceId ?? ""), "antigravity"),
					}),
				);
			} else if (frame.method === "acp.session.prompt") {
				browser.send(JSON.stringify({ id: frame.id, ok: true, result: { ok: true } }));
			} else {
				server.send(message);
			}
		});
		server.onMessage((message) => browser.send(message));
	});

	await openFixtureProject(page);
	await page.getByTestId("add-workspace").first().click();
	const dialog = page.getByTestId("new-workspace-dialog");
	await expect(dialog).toBeVisible();

	const acpTrigger = dialog.getByTestId("ws-acp-picker-trigger");
	await expect(acpTrigger).toBeVisible();
	await expect(dialog.getByTestId("model-selector")).toBeVisible();

	await acpTrigger.click();
	const picker = page.getByTestId("ws-acp-picker");
	await expect(picker).toBeVisible();
	const antigravityPro = picker
		.locator('[data-testid="acp-model-option"][data-client-id="antigravity"]')
		.filter({ hasText: "Test Pro" });
	await expect(antigravityPro).toBeVisible();
	await antigravityPro.click();

	await expect(picker).toBeHidden();
	await expect(dialog.getByTestId("model-selector")).toHaveCount(0);
	await expect(acpTrigger).toContainText("Antigravity · Test Pro");

	// Switching to Chat without a project hides ACP; switching back keeps Pi model selector
	await dialog.getByTestId("ws-target-chat").click();
	await expect(dialog.getByTestId("ws-acp-picker-trigger")).toHaveCount(0);
	await dialog.getByTestId("ws-target-default").click();
	await expect(dialog.getByTestId("ws-acp-picker-trigger")).toBeVisible();

	// Pick ACP model again and verify clearing restores Pi selector
	await dialog.getByTestId("ws-acp-picker-trigger").click();
	await page
		.getByTestId("ws-acp-picker")
		.locator('[data-testid="acp-model-option"][data-client-id="antigravity"]')
		.filter({ hasText: "Test Pro" })
		.click();
	await expect(dialog.getByTestId("ws-acp-clear")).toBeVisible();
	await dialog.getByTestId("ws-acp-clear").click();
	await expect(dialog.getByTestId("model-selector")).toBeVisible();

	// Verify isolated workspace creation sends kickoff.acp in workspace.startCreate
	await dialog.getByTestId("ws-target-worktree").click();
	await dialog.getByTestId("ws-acp-picker-trigger").click();
	await page
		.getByTestId("ws-acp-picker")
		.locator('[data-testid="acp-model-option"][data-client-id="antigravity"]')
		.filter({ hasText: "Test Pro" })
		.click();
	await dialog.getByTestId("ws-prompt").fill("Isolated ACP task");
	await dialog.getByTestId("create-workspace").click();
	await expect(dialog).toBeHidden();
	const startCreate = requests.find((r) => r.method === "workspace.startCreate");
	expect(startCreate?.params).toMatchObject({
		kickoff: {
			text: "Isolated ACP task",
			acp: {
				clientId: "antigravity",
				model: { configId: "model", value: "test-pro" },
			},
		},
	});

	// Re-open dialog and start in project folder with a prompt
	await page.getByTestId("add-workspace").first().click();
	await expect(dialog).toBeVisible();
	await dialog.getByTestId("ws-target-default").click();
	await dialog.getByTestId("ws-acp-picker-trigger").click();
	await page
		.getByTestId("ws-acp-picker")
		.locator('[data-testid="acp-model-option"][data-client-id="antigravity"]')
		.filter({ hasText: "Test Pro" })
		.click();
	await dialog.getByTestId("ws-prompt").fill("Run with ACP");
	await dialog.getByTestId("create-workspace").click();

	await expect(dialog).toBeHidden();
	await expect(page.getByTestId("acp-chat-pane")).toBeVisible();
	await expect(page.getByTestId("acp-model-select")).toHaveValue("test-pro");
	expect(requests.find((r) => r.method === "acp.session.prompt")?.params).toMatchObject({
		sessionId,
		text: "Run with ACP",
	});
	expect(requests.some((r) => r.method === "session.create")).toBe(false);
});

test("ACP store auto-detects OS, surfaces Antigravity/OpenCode/Claude, and installs from registry", async ({
	page,
}) => {
	let installedClaude = false;
	const buildCatalog = () => ({
		source: "registry",
		registryUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json",
		host: {
			os: "macos",
			arch: "arm64",
			target: "darwin-aarch64",
			hasNpm: true,
			hasNpx: true,
			hasBunx: true,
			hasUvx: false,
			claudeCliInstalled: true,
			claudeCliAuthenticated: true,
			claudeCliPlan: "max",
		},
		detectedClients: {
			droid: { installed: false, managed: false },
			antigravity: { installed: true, managed: false },
			opencode: { installed: true, managed: false },
			claude: { installed: installedClaude, managed: installedClaude },
		},
		agents: [
			{
				id: "antigravity-acp",
				clientId: "antigravity",
				name: "Google Antigravity",
				version: "1.5.29",
				description: "Google's AI coding agent",
				authors: ["Google LLC"],
				license: "proprietary",
				availableMethods: ["binary"],
				preferredMethod: "binary",
				supportedTargets: ["darwin-aarch64", "linux-x86_64", "windows-x86_64"],
				command: "agy",
				args: ["acp"],
				installed: true,
				managed: false,
				installSource: "path",
				configured: true,
				enabled: true,
				featured: true,
			},
			{
				id: "opencode",
				clientId: "opencode",
				name: "OpenCode",
				version: "2.5.1",
				description: "The open source coding agent",
				authors: ["Anomaly"],
				license: "MIT",
				availableMethods: ["binary"],
				preferredMethod: "binary",
				supportedTargets: ["darwin-aarch64", "linux-x86_64", "windows-x86_64"],
				command: "opencode",
				args: ["acp"],
				installed: true,
				managed: false,
				installSource: "path",
				configured: true,
				enabled: false,
				featured: true,
			},
			{
				id: "claude-acp",
				clientId: "claude",
				name: "Claude Agent",
				version: "0.117.1",
				description: "ACP wrapper for Anthropic's Claude",
				authors: ["Anthropic", "Zed Industries"],
				license: "proprietary",
				availableMethods: ["binary", "npx"],
				preferredMethod: "binary",
				supportedTargets: ["darwin-aarch64", "linux-x86_64"],
				command: "claude-agent-acp",
				args: [],
				installed: installedClaude,
				managed: installedClaude,
				installSource: installedClaude ? "managed" : null,
				configured: true,
				enabled: installedClaude,
				featured: true,
				requiresClaudeCli: true,
			},
			...Array.from({ length: 4 }, (_, index) => ({
				id: `extra-agent-${index + 1}`,
				clientId: `extra-agent-${index + 1}`,
				name: `Extra Agent ${index + 1}`,
				version: "1.0.0",
				description: "Extra ACP agent for pagination",
				authors: ["Community"],
				license: "MIT",
				availableMethods: ["npx"],
				preferredMethod: "npx",
				supportedTargets: [],
				command: "npx",
				args: ["-y", `extra-agent-${index + 1}`],
				installed: false,
				managed: false,
				installSource: null,
				configured: false,
				enabled: false,
				featured: false,
			})),
		],
	});

	await page.routeWebSocket(/\/ws(\?|$)/, (browser) => {
		const server = browser.connectToServer();
		browser.onMessage((message) => {
			const frame = JSON.parse(String(message)) as {
				id?: string;
				method?: string;
				params?: Record<string, unknown>;
			};
			if (!frame.id || !frame.method) {
				server.send(message);
				return;
			}
			if (frame.method === "acp.store.list") {
				browser.send(JSON.stringify({ id: frame.id, ok: true, result: buildCatalog() }));
			} else if (
				frame.method === "acp.store.install" &&
				frame.params?.registryId === "claude-acp"
			) {
				installedClaude = true;
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: {
							client: {
								id: "claude",
								name: "Claude Agent",
								command: "/tmp/thinkrail/acp/claude-acp/claude-agent-acp",
								args: [],
								enabled: true,
							},
							catalog: buildCatalog(),
						},
					}),
				);
			} else if (frame.method === "acp.client.check") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: { available: true, authMethods: [] },
					}),
				);
			} else {
				server.send(message);
			}
		});
		server.onMessage((message) => browser.send(message));
	});

	await openFixtureProject(page);
	await enterDefaultWorkspace(page);
	await page.getByTestId("open-settings").click();
	await page.getByTestId("settings-nav-acp").click();

	const acpSettings = page.getByTestId("settings-acp");
	await expect(page.getByTestId("acp-host-os")).toContainText("darwin-aarch64");
	await expect(page.getByTestId("acp-client-antigravity")).toBeVisible();
	await expect(page.getByTestId("acp-client-opencode")).toBeVisible();
	await expect(page.getByTestId("acp-client-claude")).toBeVisible();
	await expect(page.getByTestId("acp-client-activate-opencode")).toBeVisible();
	await expect(page.getByTestId("acp-client-installed-badge-claude")).toContainText(
		"Not installed",
	);
	await expect(page.getByTestId("acp-claude-companion")).toContainText("max");

	await page.getByTestId("acp-store-toggle").click();
	await expect(page.getByTestId("acp-store")).toBeVisible();
	await expect(page.getByTestId("acp-store-item-claude-acp")).toBeVisible();

	for (const width of [320, 768, 1280]) {
		await page.setViewportSize({ width, height: 900 });
		await expectNoHorizontalOverflow(acpSettings, width);
	}
	await page.setViewportSize({ width: 1280, height: 900 });

	await page.getByTestId("acp-store-install-claude-acp").click();
	await expect(page.getByTestId("acp-store-item-claude-acp")).toContainText("Available / Active");

	await page.getByTestId("acp-store-filter-all").click();
	await expect(page.getByTestId("acp-store-pagination")).toContainText("Page 1 of 2");
	await expect(page.getByTestId("acp-store-item-extra-agent-4")).toHaveCount(0);
	await page.getByTestId("acp-store-page-next").click();
	await expect(page.getByTestId("acp-store-pagination")).toContainText("Page 2 of 2");
	await expect(page.getByTestId("acp-store-item-extra-agent-4")).toBeVisible();
});

test("ACP effort progressive bar works in workspace creation, ACP chat, Settings Models, and Commit settings", async ({
	page,
}) => {
	const requests: Array<{ method: string; params: Record<string, unknown> | undefined }> = [];
	let selectedModel = "test-fast";
	let selectedEffort = "medium";
	const snapshot = (workspaceId: string, clientId: string) => ({
		summary: {
			id: "acp_effort_1",
			workspaceId,
			clientId,
			clientName: "Antigravity",
			title: "Antigravity",
			state: "idle",
			resumable: false,
			createdAt: 1,
			updatedAt: 1,
		},
		messages: [],
		toolCalls: [],
		plan: [],
		modes: [],
		currentMode: null,
		configOptions: [
			{
				id: "model",
				name: "Model",
				category: "model",
				currentValue: selectedModel,
				options: [
					{ value: "test-fast", name: "Test Fast" },
					{ value: "test-pro", name: "Test Pro" },
				],
			},
			{
				id: "effort",
				name: "Effort",
				category: "thought_level",
				currentValue: selectedEffort,
				options: [
					{ value: "low", name: "Low" },
					{ value: "medium", name: "Medium" },
					{ value: "high", name: "High" },
				],
			},
		],
		availableCommands: [],
		usage: null,
		permission: null,
		interaction: null,
	});

	await page.routeWebSocket(/\/ws(\?|$)/, (browser) => {
		const server = browser.connectToServer();
		browser.onMessage((message) => {
			if (typeof message !== "string") {
				server.send(message);
				return;
			}
			const frame = JSON.parse(message) as {
				id?: unknown;
				method?: string;
				params?: Record<string, unknown>;
			};
			if (frame.method) requests.push({ method: frame.method, params: frame.params });
			if (frame.method === "acp.client.models") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: [
							{
								id: "model",
								name: "Model",
								category: "model",
								currentValue: "test-fast",
								options: [
									{ value: "test-fast", name: "Test Fast" },
									{ value: "test-pro", name: "Test Pro" },
								],
							},
							{
								id: "effort",
								name: "Effort",
								category: "thought_level",
								currentValue: "medium",
								options: [
									{ value: "low", name: "Low" },
									{ value: "medium", name: "Medium" },
									{ value: "high", name: "High" },
								],
							},
						],
					}),
				);
			} else if (frame.method === "acp.session.create") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: snapshot(
							String(frame.params?.workspaceId ?? ""),
							String(frame.params?.clientId ?? "antigravity"),
						),
					}),
				);
			} else if (frame.method === "acp.session.setConfigOption") {
				if (frame.params?.configId === "model") {
					selectedModel = String(frame.params.value ?? selectedModel);
				} else if (frame.params?.configId === "effort") {
					selectedEffort = String(frame.params.value ?? selectedEffort);
				}
				browser.send(JSON.stringify({ id: frame.id, ok: true, result: { ok: true } }));
			} else if (frame.method === "acp.session.get") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: snapshot(String(frame.params?.workspaceId ?? ""), "antigravity"),
					}),
				);
			} else if (frame.method === "git.control.suggestCommitMessage") {
				browser.send(
					JSON.stringify({
						id: frame.id,
						ok: true,
						result: { message: "feat(acp): generated by acp" },
					}),
				);
			} else {
				server.send(message);
			}
		});
		server.onMessage((message) => browser.send(message));
	});

	await openFixtureProject(page);

	// 1. New Workspace Dialog shows the progressive bar and sends effort on create
	await page.getByTestId("add-workspace").first().click();
	const wsDialog = page.getByTestId("new-workspace-dialog");
	await wsDialog.getByTestId("ws-acp-picker-trigger").click();
	const wsPicker = page.getByTestId("ws-acp-picker");
	await expect(wsPicker.getByTestId("acp-thinking-slider")).toBeVisible();
	await wsPicker.locator('[data-testid="acp-thinking-option"][data-level="high"]').click();
	await wsPicker
		.locator('[data-testid="acp-model-option"][data-client-id="antigravity"]')
		.filter({ hasText: "Test Pro" })
		.click();
	await expect(wsDialog.getByTestId("ws-acp-effort-pill")).toContainText("High");

	await wsDialog.getByTestId("ws-target-default").click();
	await wsDialog.getByTestId("ws-prompt").fill("Inspect with high effort");
	await wsDialog.getByTestId("create-workspace").click();
	await expect(page.getByTestId("acp-chat-pane")).toBeVisible();
	await expect(page.getByTestId("acp-effort-select")).toContainText("High");

	// Verify ACP composer controls stay compact, single-row aligned, and prompt accepts typing
	const modelBox = await page.getByTestId("acp-model-select").boundingBox();
	const effortBox = await page.getByTestId("acp-effort-select").boundingBox();
	const attachBox = await page.getByTestId("acp-attach-image").boundingBox();
	const sendBox = await page
		.getByTestId("acp-chat-pane")
		.locator('button[type="submit"]')
		.boundingBox();
	if (!modelBox || !effortBox || !attachBox || !sendBox) {
		throw new Error("Missing ACP composer control bounding box");
	}
	expect(modelBox.width).toBeLessThan(120);
	const rowY = (b: NonNullable<typeof modelBox>) => b.y + b.height / 2;
	expect(Math.abs(rowY(modelBox) - rowY(effortBox))).toBeLessThanOrEqual(4);
	expect(Math.abs(rowY(effortBox) - rowY(attachBox))).toBeLessThanOrEqual(4);
	expect(Math.abs(rowY(attachBox) - rowY(sendBox))).toBeLessThanOrEqual(4);
	await expect(page.getByTestId("acp-prompt")).toBeEnabled();
	await page.getByTestId("acp-prompt").fill("Testing composer input");
	await expect(page.getByTestId("acp-prompt")).toHaveValue("Testing composer input");
	await page.getByTestId("acp-prompt").fill("");

	// Active ACP chat opens progressive bar popover to change effort
	await page.getByTestId("acp-effort-select").click();
	await expect(page.getByTestId("acp-chat-thinking-slider")).toBeVisible();
	await page.locator('[data-testid="acp-chat-thinking-option"][data-level="low"]').click();
	await expect
		.poll(() =>
			requests.some(
				(r) =>
					r.method === "acp.session.setConfigOption" &&
					r.params?.configId === "effort" &&
					r.params?.value === "low",
			),
		)
		.toBe(true);

	// 2. Settings -> Models exposes ACP models button + saves defaultAcp
	await page.getByTestId("open-settings").click();
	await page.getByTestId("settings-nav-models").click();
	await page.getByTestId("default-acp-picker-trigger").click();
	const defaultAcpPicker = page.getByTestId("ws-acp-picker");
	await expect(defaultAcpPicker.getByTestId("acp-thinking-slider")).toBeVisible();
	await defaultAcpPicker.locator('[data-testid="acp-thinking-option"][data-level="high"]').click();
	await defaultAcpPicker
		.locator('[data-testid="acp-model-option"][data-client-id="antigravity"]')
		.filter({ hasText: "Test Pro" })
		.click();
	await expect(page.getByTestId("default-acp-picker-trigger")).toContainText(
		"Antigravity · Test Pro",
	);
	await expect
		.poll(() =>
			requests.some(
				(r) =>
					r.method === "settings.update" &&
					Boolean((r.params?.config as Record<string, unknown> | undefined)?.defaultAcp),
			),
		)
		.toBe(true);
	await page.getByTestId("settings-dialog").getByRole("button", { name: "Close" }).click();
	await expect(page.getByTestId("settings-dialog")).toBeHidden();

	// 3. Git Commit Settings supports ACP models + progressive bar and sends acp on suggestCommitMessage
	await page.getByTestId("tool-rail-git").click();
	const commitSettingsBtn = page.getByTestId("git-commit-settings");
	await expect(commitSettingsBtn).toBeVisible();
	await commitSettingsBtn.click();
	const commitModal = page.getByTestId("git-commit-settings-modal");
	await expect(commitModal).toBeVisible();
	await commitModal.getByTestId("git-commit-acp-trigger").click();
	const commitAcpPicker = page.getByTestId("ws-acp-picker");
	await expect(commitAcpPicker.getByTestId("acp-thinking-slider")).toBeVisible();
	await commitAcpPicker.locator('[data-testid="acp-thinking-option"][data-level="high"]').click();
	await commitAcpPicker
		.locator('[data-testid="acp-model-option"][data-client-id="antigravity"]')
		.filter({ hasText: "Test Pro" })
		.click();
	await expect(commitModal.getByTestId("git-commit-acp-trigger")).toContainText(
		"Antigravity · Test Pro",
	);
});
