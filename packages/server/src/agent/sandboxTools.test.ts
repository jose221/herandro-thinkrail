import { afterEach, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { childExtensionFactories, HOST_INLINE_FACTORIES } from "./extensions";
import {
	ALLOW_GLOBAL_CHOICE,
	ALLOW_PROJECT_CHOICE,
	ALLOW_SERVICE_LINK_CHOICE,
	ALLOW_TEMPORARY_CHOICE,
	createSandboxListLinksTool,
	createSandboxRequestNetworkTool,
	createSandboxRequestPrivateCidrTool,
	createSandboxRequestServiceLinkTool,
	DENY_CHOICE,
	SANDBOX_LIST_LINKS_TOOL_NAME,
	SANDBOX_REQUEST_NETWORK_TOOL_NAME,
	SANDBOX_REQUEST_PRIVATE_CIDR_TOOL_NAME,
	SANDBOX_REQUEST_SERVICE_LINK_TOOL_NAME,
	type SandboxNetworkPlan,
	sandboxToolsExtension,
	setSandboxToolsHost,
} from "./sandboxTools";

afterEach(() => setSandboxToolsHost(null));

const ctx = {
	cwd: "/projects/app/workspace-1",
	hasUI: true,
	sessionManager: { getSessionId: () => "s-1" },
} as unknown as Parameters<ReturnType<typeof createSandboxRequestNetworkTool>["execute"]>[4];

const needsApprovalPlan: Extract<SandboxNetworkPlan, { kind: "needs-approval" }> = {
	kind: "needs-approval",
	environmentId: "env-1",
	environmentName: "evolution-api",
	projectName: "evolution-api",
	missingHosts: ["go.dev", "dl.google.com"],
	alreadyAllowedHosts: [],
};

test("sandbox_request_network is a host tool for top-level chats only", () => {
	const registered: string[] = [];
	const pi = {
		registerTool: (tool: { name: string }) => registered.push(tool.name),
	} as unknown as ExtensionAPI;
	sandboxToolsExtension(pi);
	expect(registered).toEqual([
		SANDBOX_REQUEST_NETWORK_TOOL_NAME,
		SANDBOX_REQUEST_PRIVATE_CIDR_TOOL_NAME,
		SANDBOX_LIST_LINKS_TOOL_NAME,
		SANDBOX_REQUEST_SERVICE_LINK_TOOL_NAME,
	]);
	expect(HOST_INLINE_FACTORIES).toContain(sandboxToolsExtension);
	expect(childExtensionFactories("w1")).not.toContain(sandboxToolsExtension);
});

test("returns early when the workspace is not sandboxed or hosts are already allowed", async () => {
	setSandboxToolsHost({
		plan: async () => ({
			kind: "not-sandboxed",
			reason: "Sandbox is disabled for this workspace.",
		}),
		approve: async () => {
			throw new Error("should not approve");
		},
	});
	let asked = 0;
	const offResult = await createSandboxRequestNetworkTool(
		async () => {
			asked += 1;
			return ALLOW_PROJECT_CHOICE;
		},
		() => "ws-1",
	).execute("c-1", { hosts: ["go.dev"], reason: "Install Go" }, undefined, undefined, ctx);
	expect(asked).toBe(0);
	expect(offResult.details).toEqual({
		kind: "not-sandboxed",
		reason: "Sandbox is disabled for this workspace.",
	});

	setSandboxToolsHost({
		plan: async () => ({
			kind: "already-allowed",
			environmentName: "evolution-api",
			allowedHosts: ["proxy.golang.org"],
		}),
		approve: async () => {
			throw new Error("should not approve");
		},
	});
	const alreadyResult = await createSandboxRequestNetworkTool(
		async () => {
			asked += 1;
			return ALLOW_PROJECT_CHOICE;
		},
		() => "ws-1",
	).execute(
		"c-2",
		{ hosts: ["proxy.golang.org"], reason: "Fetch Go modules" },
		undefined,
		undefined,
		ctx,
	);
	expect(asked).toBe(0);
	expect(alreadyResult.details).toEqual({
		kind: "already-allowed",
		environmentName: "evolution-api",
		allowedHosts: ["proxy.golang.org"],
	});
});

test("approving temporarily, for project, or globally applies the chosen scope", async () => {
	const approvedScopes: string[] = [];
	setSandboxToolsHost({
		plan: async () => needsApprovalPlan,
		approve: async (_workspaceId, hosts, scope) => {
			approvedScopes.push(`${scope}:${hosts.join(",")}`);
			return {
				approved: true,
				scope,
				addedHosts: [...hosts],
				allowedHosts: ["registry.npmjs.org", ...hosts],
				hotReloaded: true,
			};
		},
	});

	for (const [choice, expectedScope] of [
		[ALLOW_TEMPORARY_CHOICE, "temporary"],
		[ALLOW_PROJECT_CHOICE, "project"],
		[ALLOW_GLOBAL_CHOICE, "global"],
	] as const) {
		const res = await createSandboxRequestNetworkTool(
			async () => choice,
			() => "ws-1",
		).execute(
			"c-3",
			{ hosts: ["go.dev", "dl.google.com"], reason: "Install Go" },
			undefined,
			undefined,
			ctx,
		);
		expect(res.details).toMatchObject({ approved: true, scope: expectedScope, hotReloaded: true });
	}
	expect(approvedScopes).toEqual([
		"temporary:go.dev,dl.google.com",
		"project:go.dev,dl.google.com",
		"global:go.dev,dl.google.com",
	]);
});

test("denying or dismissing never mutates the allowlist", async () => {
	let approveCalls = 0;
	setSandboxToolsHost({
		plan: async () => needsApprovalPlan,
		approve: async () => {
			approveCalls += 1;
			throw new Error("should not approve");
		},
	});

	for (const choice of [DENY_CHOICE, undefined]) {
		const res = await createSandboxRequestNetworkTool(
			async () => choice,
			() => "ws-1",
		).execute("c-4", { hosts: ["go.dev"], reason: "Install Go" }, undefined, undefined, ctx);
		expect(res.details).toEqual({
			approved: false,
			scope: "denied",
			deniedHosts: ["go.dev", "dl.google.com"],
		});
	}
	expect(approveCalls).toBe(0);
});

test("sandbox_list_links and sandbox_request_service_link enforce explicit approval", async () => {
	let approvedCount = 0;
	setSandboxToolsHost({
		plan: async () => needsApprovalPlan,
		approve: async () => {
			throw new Error("unused");
		},
		listLinks: async () => ({
			environments: [
				{ id: "env-front", name: "front", state: "running" },
				{ id: "env-api", name: "api", state: "running" },
			],
			links: [],
		}),
		planServiceLink: async () => ({
			kind: "needs-approval",
			sourceEnvironmentId: "env-front",
			sourceEnvironmentName: "front",
			targetEnvironmentId: "env-api",
			targetEnvironmentName: "api",
			targetPort: 5001,
			listenPort: 5001,
			alias: "hotels-api",
			url: "http://hotels-api.sandbox.internal:5001",
		}),
		approveServiceLink: async () => {
			approvedCount += 1;
			return {
				url: "http://hotels-api.sandbox.internal:5001",
				link: {
					id: "link-1",
					sourceEnvironmentId: "env-front",
					targetEnvironmentId: "env-api",
					targetPort: 5001,
					listenPort: 5001,
					alias: "hotels-api",
					createdAt: 1,
				},
			};
		},
	});

	const listRes = await createSandboxListLinksTool().execute("l-1", {}, undefined, undefined, ctx);
	expect(listRes.details.environments).toHaveLength(2);

	const deniedRes = await createSandboxRequestServiceLinkTool(
		async () => DENY_CHOICE,
		() => "ws-front",
	).execute(
		"l-2",
		{
			targetEnvironmentId: "env-api",
			targetPort: 5001,
			alias: "hotels-api",
			reason: "Call internal hotels API",
		},
		undefined,
		undefined,
		ctx,
	);
	expect(deniedRes.details).toMatchObject({ approved: false, scope: "denied" });
	expect(approvedCount).toBe(0);

	const approvedRes = await createSandboxRequestServiceLinkTool(
		async () => ALLOW_SERVICE_LINK_CHOICE,
		() => "ws-front",
	).execute(
		"l-3",
		{
			targetEnvironmentId: "env-api",
			targetPort: 5001,
			alias: "hotels-api",
			reason: "Call internal hotels API",
		},
		undefined,
		undefined,
		ctx,
	);
	expect(approvedRes.details).toMatchObject({
		approved: true,
		url: "http://hotels-api.sandbox.internal:5001",
	});
	expect(approvedCount).toBe(1);
});

test("sandbox_request_private_cidr enforces explicit approval and supports project/global scopes", async () => {
	const approvedScopes: string[] = [];
	setSandboxToolsHost({
		plan: async () => needsApprovalPlan,
		approve: async () => {
			throw new Error("unused");
		},
		planPrivateCidrs: async () => ({
			kind: "needs-approval",
			environmentId: "env-1",
			environmentName: "app",
			projectName: "app",
			missingCidrs: ["10.0.0.0/16"],
			alreadyAllowedCidrs: [],
		}),
		approvePrivateCidrs: async (_ws, cidrs, scope) => {
			approvedScopes.push(scope);
			return {
				approved: true,
				scope,
				addedCidrs: [...cidrs],
				allowedCidrs: [...cidrs],
				hotReloaded: true,
			};
		},
	});

	const denied = await createSandboxRequestPrivateCidrTool(
		async () => DENY_CHOICE,
		() => "ws-1",
	).execute(
		"c-1",
		{ cidrs: ["10.0.0.0/16"], reason: "Reach internal VPN API" },
		undefined,
		undefined,
		ctx,
	);
	expect(denied.details).toMatchObject({ approved: false, scope: "denied" });
	expect(approvedScopes).toEqual([]);

	const approved = await createSandboxRequestPrivateCidrTool(
		async () => ALLOW_PROJECT_CHOICE,
		() => "ws-1",
	).execute(
		"c-2",
		{ cidrs: ["10.0.0.0/16"], reason: "Reach internal VPN API" },
		undefined,
		undefined,
		ctx,
	);
	expect(approved.details).toMatchObject({ approved: true, scope: "project" });
	expect(approvedScopes).toEqual(["project"]);

	const approvedGlobal = await createSandboxRequestPrivateCidrTool(
		async () => ALLOW_GLOBAL_CHOICE,
		() => "ws-1",
	).execute(
		"c-3",
		{ cidrs: ["100.64.0.0/10"], reason: "Reach Tailscale API" },
		undefined,
		undefined,
		ctx,
	);
	expect(approvedGlobal.details).toMatchObject({ approved: true, scope: "global" });
	expect(approvedScopes).toEqual(["project", "global"]);
});
