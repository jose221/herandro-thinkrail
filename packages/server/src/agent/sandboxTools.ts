import type {
	AgentToolResult,
	ExtensionAPI,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type {
	SandboxAllowScope,
	SandboxEnvironment,
	SandboxServiceLink,
} from "@thinkrail/contracts";
import { type Static, Type } from "typebox";
import { selectForToolCall } from "./webUiContext";
import { workspaceIdAt } from "./workspaceTools";

export const SANDBOX_REQUEST_NETWORK_TOOL_NAME = "sandbox_request_network";
export const SANDBOX_REQUEST_PRIVATE_CIDR_TOOL_NAME = "sandbox_request_private_cidr";
export const SANDBOX_LIST_LINKS_TOOL_NAME = "sandbox_list_links";
export const SANDBOX_REQUEST_SERVICE_LINK_TOOL_NAME = "sandbox_request_service_link";
export const ALLOW_TEMPORARY_CHOICE = "Allow temporarily (until sandbox stops)";
export const ALLOW_PROJECT_CHOICE = "Allow for this project";
export const ALLOW_GLOBAL_CHOICE = "Allow globally";
export const ALLOW_SERVICE_LINK_CHOICE = "Allow service link";
export const DENY_CHOICE = "Deny";

export const SandboxRequestNetworkSchema = Type.Object({
	hosts: Type.Array(Type.String({ minLength: 1, maxLength: 253 }), {
		minItems: 1,
		maxItems: 10,
		description:
			"Hostnames or wildcard domains to allow through the sandbox egress proxy (for example, ['go.dev', 'dl.google.com'] or ['*.golang.org']).",
	}),
	reason: Type.String({
		minLength: 1,
		maxLength: 300,
		description:
			"Short explanation shown to the user describing why this network access is needed (for example, 'Download and install the Go toolchain into /home/sandbox').",
	}),
});

export type SandboxRequestNetworkParams = Static<typeof SandboxRequestNetworkSchema>;

export type SandboxNetworkPlan =
	| { kind: "not-sandboxed"; reason: string }
	| { kind: "already-allowed"; environmentName: string; allowedHosts: string[] }
	| {
			kind: "needs-approval";
			environmentId: string;
			environmentName: string;
			projectName: string;
			missingHosts: string[];
			alreadyAllowedHosts: string[];
	  };

export interface SandboxNetworkApprovalResult {
	approved: true;
	scope: SandboxAllowScope;
	addedHosts: string[];
	allowedHosts: string[];
	hotReloaded: boolean;
}

export type SandboxRequestNetworkDetails =
	| SandboxNetworkPlan
	| SandboxNetworkApprovalResult
	| { approved: false; scope: "denied"; deniedHosts: string[] }
	| { stage: "approval"; hosts: string[]; reason: string; environmentName: string };

export const SandboxListLinksSchema = Type.Object({});

export const SandboxRequestServiceLinkSchema = Type.Object({
	targetEnvironmentId: Type.String({
		minLength: 1,
		maxLength: 128,
		description:
			"Target sandbox environment ID (from sandbox_list_links) exposing the single TCP port.",
	}),
	targetPort: Type.Integer({
		minimum: 1,
		maximum: 65535,
		description: "Single TCP port exposed from the target sandbox (for example, 5001 or 3000).",
	}),
	alias: Type.String({
		minLength: 1,
		maxLength: 48,
		description:
			"Short DNS alias for the link inside this workspace's sandbox (reachable as http://<alias>.sandbox.internal:<listenPort>).",
	}),
	listenPort: Type.Optional(
		Type.Integer({
			minimum: 1,
			maximum: 65535,
			description: "Optional port exposed inside the source sandbox; defaults to targetPort.",
		}),
	),
	reason: Type.String({
		minLength: 1,
		maxLength: 300,
		description: "Short explanation shown to the user describing why this service link is needed.",
	}),
});

export type SandboxRequestServiceLinkParams = Static<typeof SandboxRequestServiceLinkSchema>;

export interface SandboxLinksSnapshot {
	environments: Array<{
		id: string;
		name: string;
		state: SandboxEnvironment["state"];
	}>;
	links: Array<SandboxServiceLink & { url: string }>;
}

export type SandboxServiceLinkPlan =
	| { kind: "not-sandboxed"; reason: string }
	| { kind: "already-linked"; url: string; link: SandboxServiceLink }
	| {
			kind: "needs-approval";
			sourceEnvironmentId: string;
			sourceEnvironmentName: string;
			targetEnvironmentId: string;
			targetEnvironmentName: string;
			targetPort: number;
			listenPort: number;
			alias: string;
			url: string;
	  };

export type SandboxRequestServiceLinkDetails =
	| SandboxServiceLinkPlan
	| { approved: true; link: SandboxServiceLink; url: string }
	| { approved: false; scope: "denied"; targetEnvironmentId: string; targetPort: number }
	| { stage: "approval"; alias: string; url: string; reason: string };

export type SandboxPrivateCidrScope = "project" | "global";

export const SandboxRequestPrivateCidrSchema = Type.Object({
	cidrs: Type.Array(Type.String({ minLength: 1, maxLength: 64 }), {
		minItems: 1,
		maxItems: 10,
		description:
			"Private or VPN IPv4/IPv6 CIDR ranges (or single IPs) to allow through the sandbox egress proxy. Only RFC1918 (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16), CGNAT/Tailscale (100.64.0.0/10), and IPv6 ULA (fc00::/7) are permitted.",
	}),
	reason: Type.String({
		minLength: 1,
		maxLength: 300,
		description:
			"Short explanation shown to the user describing why access to this private/VPN range is needed.",
	}),
});

export type SandboxRequestPrivateCidrParams = Static<typeof SandboxRequestPrivateCidrSchema>;

export type SandboxPrivateCidrPlan =
	| { kind: "not-sandboxed"; reason: string }
	| { kind: "already-allowed"; environmentName: string; allowedCidrs: string[] }
	| {
			kind: "needs-approval";
			environmentId: string;
			environmentName: string;
			projectName: string;
			missingCidrs: string[];
			alreadyAllowedCidrs: string[];
	  };

export interface SandboxPrivateCidrApprovalResult {
	approved: true;
	scope: SandboxPrivateCidrScope;
	addedCidrs: string[];
	allowedCidrs: string[];
	hotReloaded: boolean;
}

export type SandboxRequestPrivateCidrDetails =
	| SandboxPrivateCidrPlan
	| SandboxPrivateCidrApprovalResult
	| { approved: false; scope: "denied"; deniedCidrs: string[] }
	| { stage: "approval"; cidrs: string[]; reason: string; environmentName: string };

export interface SandboxToolsHost {
	plan: (
		workspaceId: string,
		hosts: readonly string[],
		signal?: AbortSignal,
	) => Promise<SandboxNetworkPlan>;
	approve: (
		workspaceId: string,
		hosts: readonly string[],
		scope: SandboxAllowScope,
		signal?: AbortSignal,
	) => Promise<SandboxNetworkApprovalResult>;
	planPrivateCidrs?: (
		workspaceId: string,
		cidrs: readonly string[],
		signal?: AbortSignal,
	) => Promise<SandboxPrivateCidrPlan>;
	approvePrivateCidrs?: (
		workspaceId: string,
		cidrs: readonly string[],
		scope: SandboxPrivateCidrScope,
		signal?: AbortSignal,
	) => Promise<SandboxPrivateCidrApprovalResult>;
	listLinks?: () => Promise<SandboxLinksSnapshot>;
	planServiceLink?: (
		workspaceId: string,
		input: {
			targetEnvironmentId: string;
			targetPort: number;
			alias: string;
			listenPort?: number;
		},
	) => Promise<SandboxServiceLinkPlan>;
	approveServiceLink?: (
		workspaceId: string,
		input: {
			targetEnvironmentId: string;
			targetPort: number;
			alias: string;
			listenPort?: number;
		},
	) => Promise<{ link: SandboxServiceLink; url: string }>;
}

export type AskToAllowSandboxNetwork = (
	sessionId: string,
	toolCallId: string,
	plan: Extract<SandboxNetworkPlan, { kind: "needs-approval" }>,
	reason: string,
	signal?: AbortSignal,
) => Promise<string | undefined>;

export type AskToAllowSandboxServiceLink = (
	sessionId: string,
	toolCallId: string,
	plan: Extract<SandboxServiceLinkPlan, { kind: "needs-approval" }>,
	reason: string,
	signal?: AbortSignal,
) => Promise<string | undefined>;

export type AskToAllowSandboxPrivateCidr = (
	sessionId: string,
	toolCallId: string,
	plan: Extract<SandboxPrivateCidrPlan, { kind: "needs-approval" }>,
	reason: string,
	signal?: AbortSignal,
) => Promise<string | undefined>;

const unavailableHost: SandboxToolsHost = {
	plan: () => {
		throw new Error("Sandbox network approval is not available on this host.");
	},
	approve: () => {
		throw new Error("Sandbox network approval is not available on this host.");
	},
};

let host: SandboxToolsHost = unavailableHost;

export function setSandboxToolsHost(next: SandboxToolsHost | null): void {
	host = next ?? unavailableHost;
}

const GUIDELINES = [
	"When running in a sandboxed workspace and a download, package registry, or outbound domain is blocked by the egress proxy (or needed to install a toolchain/binary into /home/sandbox), call sandbox_request_network to ask the user for permission before retrying.",
	"Install missing project binaries/toolchains in user-space under /home/sandbox (for example /home/sandbox/go, /home/sandbox/.local/bin, /home/sandbox/bin); the container root filesystem is read-only and /tmp is mounted noexec.",
	"If the user denies sandbox_request_network, do not retry the same download or bypass the sandbox via ssh_exec unless the user asks.",
];

export function sandboxNetworkQuestion(
	plan: Extract<SandboxNetworkPlan, { kind: "needs-approval" }>,
	reason: string,
): string {
	return `Allow sandbox network access to ${plan.missingHosts.join(", ")}?\n${reason}`;
}

export const askToAllowSandboxNetwork: AskToAllowSandboxNetwork = (
	sessionId,
	toolCallId,
	plan,
	reason,
	signal,
) =>
	selectForToolCall(
		sessionId,
		{
			toolCallId,
			toolInput: {
				hosts: plan.missingHosts,
				reason,
				environment: plan.environmentName,
			},
		},
		sandboxNetworkQuestion(plan, reason),
		[ALLOW_TEMPORARY_CHOICE, ALLOW_PROJECT_CHOICE, ALLOW_GLOBAL_CHOICE, DENY_CHOICE],
		signal ? { signal } : undefined,
	);

function scopeForChoice(choice: string | undefined): SandboxAllowScope | null {
	if (choice === ALLOW_TEMPORARY_CHOICE) return "temporary";
	if (choice === ALLOW_PROJECT_CHOICE) return "project";
	if (choice === ALLOW_GLOBAL_CHOICE) return "global";
	return null;
}

export function createSandboxRequestNetworkTool(
	ask: AskToAllowSandboxNetwork = askToAllowSandboxNetwork,
	resolveWorkspaceId: (cwd: string) => string = workspaceIdAt,
): ToolDefinition<typeof SandboxRequestNetworkSchema, SandboxRequestNetworkDetails> {
	return {
		name: SANDBOX_REQUEST_NETWORK_TOOL_NAME,
		label: "Request Sandbox Network",
		description:
			"Ask the user for permission to allow specific outbound domain(s) through the sandbox egress proxy (temporarily until stop, for the project, or globally) and hot-reload the running proxy.",
		promptSnippet: "Request user approval for blocked outbound domains in the sandbox",
		promptGuidelines: GUIDELINES,
		parameters: SandboxRequestNetworkSchema,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			const typed = params as SandboxRequestNetworkParams;
			const workspaceId = resolveWorkspaceId(ctx.cwd);
			const plan = await host.plan(workspaceId, typed.hosts, signal);
			if (plan.kind === "not-sandboxed") {
				return {
					content: [{ type: "text", text: plan.reason }],
					details: plan,
				};
			}
			if (plan.kind === "already-allowed") {
				return {
					content: [
						{
							type: "text",
							text: `Already allowed in sandbox "${plan.environmentName}": ${plan.allowedHosts.join(", ")}.`,
						},
					],
					details: plan,
				};
			}
			const waiting: AgentToolResult<SandboxRequestNetworkDetails> = {
				content: [
					{
						type: "text",
						text: `Waiting for user approval to allow ${plan.missingHosts.join(", ")} in sandbox "${plan.environmentName}".`,
					},
				],
				details: {
					stage: "approval",
					hosts: plan.missingHosts,
					reason: typed.reason,
					environmentName: plan.environmentName,
				},
			};
			onUpdate?.(waiting);
			const choice = await ask(
				ctx.sessionManager.getSessionId(),
				toolCallId,
				plan,
				typed.reason,
				signal,
			);
			if (signal?.aborted) {
				throw new Error("Stopped; sandbox allowlist was not changed.");
			}
			const scope = scopeForChoice(choice);
			if (!scope) {
				return {
					content: [
						{
							type: "text",
							text: `User denied sandbox network access to ${plan.missingHosts.join(", ")}. Do not retry those hosts.`,
						},
					],
					details: {
						approved: false,
						scope: "denied",
						deniedHosts: plan.missingHosts,
					},
				};
			}
			const result = await host.approve(workspaceId, plan.missingHosts, scope, signal);
			return {
				content: [
					{
						type: "text",
						text: `Approved (${result.scope}) for sandbox "${plan.environmentName}": ${result.addedHosts.join(", ") || plan.missingHosts.join(", ")}. Proxy allowlist reloaded live; you can retry now.`,
					},
				],
				details: result,
			};
		},
	};
}

export function sandboxServiceLinkQuestion(
	plan: Extract<SandboxServiceLinkPlan, { kind: "needs-approval" }>,
	reason: string,
): string {
	return `Allow unidirectional TCP link from "${plan.sourceEnvironmentName}" to "${plan.targetEnvironmentName}:${plan.targetPort}" at ${plan.url}?\n${reason}`;
}

export const askToAllowSandboxServiceLink: AskToAllowSandboxServiceLink = (
	sessionId,
	toolCallId,
	plan,
	reason,
	signal,
) =>
	selectForToolCall(
		sessionId,
		{
			toolCallId,
			toolInput: {
				source: plan.sourceEnvironmentName,
				target: plan.targetEnvironmentName,
				targetPort: plan.targetPort,
				url: plan.url,
				reason,
			},
		},
		sandboxServiceLinkQuestion(plan, reason),
		[ALLOW_SERVICE_LINK_CHOICE, DENY_CHOICE],
		signal ? { signal } : undefined,
	);

export function createSandboxListLinksTool(): ToolDefinition<
	typeof SandboxListLinksSchema,
	SandboxLinksSnapshot
> {
	return {
		name: SANDBOX_LIST_LINKS_TOOL_NAME,
		label: "List Sandbox Links",
		description:
			"List sandbox environments and active unidirectional sandbox-to-sandbox TCP service links.",
		promptSnippet: "Discover sandbox environments and active service links",
		parameters: SandboxListLinksSchema,
		async execute() {
			if (!host.listLinks) {
				throw new Error("Sandbox service links are not available on this host.");
			}
			const snapshot = await host.listLinks();
			return {
				content: [{ type: "text", text: JSON.stringify(snapshot, null, 2) }],
				details: snapshot,
			};
		},
	};
}

export function createSandboxRequestServiceLinkTool(
	ask: AskToAllowSandboxServiceLink = askToAllowSandboxServiceLink,
	resolveWorkspaceId: (cwd: string) => string = workspaceIdAt,
): ToolDefinition<typeof SandboxRequestServiceLinkSchema, SandboxRequestServiceLinkDetails> {
	return {
		name: SANDBOX_REQUEST_SERVICE_LINK_TOOL_NAME,
		label: "Request Sandbox Service Link",
		description:
			"Ask the user for permission to create a unidirectional TCP bridge exposing one port from another sandbox environment into this workspace's sandbox at http://<alias>.sandbox.internal:<listenPort>.",
		promptSnippet: "Request a single-port bridge to another sandbox environment",
		promptGuidelines: [
			"Call sandbox_list_links first to find the exact targetEnvironmentId and check existing links.",
			"Only request the single TCP port needed; service links are unidirectional and never share files or reverse access.",
			"If the user denies sandbox_request_service_link, do not bypass sandbox isolation.",
		],
		parameters: SandboxRequestServiceLinkSchema,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			if (!host.planServiceLink || !host.approveServiceLink) {
				throw new Error("Sandbox service links are not available on this host.");
			}
			const typed = params as SandboxRequestServiceLinkParams;
			const workspaceId = resolveWorkspaceId(ctx.cwd);
			const linkInput = {
				targetEnvironmentId: typed.targetEnvironmentId,
				targetPort: typed.targetPort,
				alias: typed.alias,
				...(typed.listenPort !== undefined ? { listenPort: typed.listenPort } : {}),
			};
			const plan = await host.planServiceLink(workspaceId, linkInput);
			if (plan.kind === "not-sandboxed") {
				return { content: [{ type: "text", text: plan.reason }], details: plan };
			}
			if (plan.kind === "already-linked") {
				return {
					content: [
						{
							type: "text",
							text: `Service link already exists and is reachable at ${plan.url}.`,
						},
					],
					details: plan,
				};
			}
			onUpdate?.({
				content: [
					{
						type: "text",
						text: `Waiting for user approval to link "${plan.sourceEnvironmentName}" -> "${plan.targetEnvironmentName}:${plan.targetPort}" at ${plan.url}.`,
					},
				],
				details: { stage: "approval", alias: plan.alias, url: plan.url, reason: typed.reason },
			});
			const choice = await ask(
				ctx.sessionManager.getSessionId(),
				toolCallId,
				plan,
				typed.reason,
				signal,
			);
			if (signal?.aborted) {
				throw new Error("Stopped; sandbox service link was not created.");
			}
			if (choice !== ALLOW_SERVICE_LINK_CHOICE) {
				return {
					content: [
						{
							type: "text",
							text: `User denied sandbox service link to ${plan.targetEnvironmentName}:${plan.targetPort}.`,
						},
					],
					details: {
						approved: false,
						scope: "denied",
						targetEnvironmentId: plan.targetEnvironmentId,
						targetPort: plan.targetPort,
					},
				};
			}
			const result = await host.approveServiceLink(workspaceId, linkInput);
			return {
				content: [
					{
						type: "text",
						text: `Approved service link created: ${result.url} (forwards strictly to ${plan.targetEnvironmentName}:${plan.targetPort}). Bypasses HTTP_PROXY via .sandbox.internal.`,
					},
				],
				details: { approved: true, link: result.link, url: result.url },
			};
		},
	};
}

export function sandboxPrivateCidrQuestion(
	plan: Extract<SandboxPrivateCidrPlan, { kind: "needs-approval" }>,
	reason: string,
): string {
	return `Allow sandbox egress to private/VPN IP range(s) ${plan.missingCidrs.join(", ")}?\n${reason}`;
}

export const askToAllowSandboxPrivateCidr: AskToAllowSandboxPrivateCidr = (
	sessionId,
	toolCallId,
	plan,
	reason,
	signal,
) =>
	selectForToolCall(
		sessionId,
		{
			toolCallId,
			toolInput: {
				cidrs: plan.missingCidrs,
				reason,
				environment: plan.environmentName,
			},
		},
		sandboxPrivateCidrQuestion(plan, reason),
		[ALLOW_PROJECT_CHOICE, ALLOW_GLOBAL_CHOICE, DENY_CHOICE],
		signal ? { signal } : undefined,
	);

function privateCidrScopeForChoice(choice: string | undefined): SandboxPrivateCidrScope | null {
	if (choice === ALLOW_PROJECT_CHOICE) return "project";
	if (choice === ALLOW_GLOBAL_CHOICE) return "global";
	return null;
}

export function createSandboxRequestPrivateCidrTool(
	ask: AskToAllowSandboxPrivateCidr = askToAllowSandboxPrivateCidr,
	resolveWorkspaceId: (cwd: string) => string = workspaceIdAt,
): ToolDefinition<typeof SandboxRequestPrivateCidrSchema, SandboxRequestPrivateCidrDetails> {
	return {
		name: SANDBOX_REQUEST_PRIVATE_CIDR_TOOL_NAME,
		label: "Request Sandbox Private CIDR",
		description:
			"Ask the user for permission to allow specific private/VPN IP ranges (RFC1918, CGNAT/Tailscale 100.64.0.0/10, or IPv6 ULA) through the sandbox egress proxy and hot-reload the running proxy.",
		promptSnippet: "Request user approval for private/VPN CIDR ranges in the sandbox",
		promptGuidelines: [
			"Only request narrow CIDR ranges or single IPs needed for an approved VPN/corporate service; hostnames must still be approved via sandbox_request_network.",
			"Loopback (127.0.0.0/8, ::1), unspecified (0.0.0.0/8), and link-local/metadata (169.254.0.0/16, fe80::/10) are permanently refused.",
			"If the user denies sandbox_request_private_cidr, do not retry or bypass the sandbox.",
		],
		parameters: SandboxRequestPrivateCidrSchema,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			if (!host.planPrivateCidrs || !host.approvePrivateCidrs) {
				throw new Error("Sandbox private CIDR approval is not available on this host.");
			}
			const typed = params as SandboxRequestPrivateCidrParams;
			const workspaceId = resolveWorkspaceId(ctx.cwd);
			const plan = await host.planPrivateCidrs(workspaceId, typed.cidrs, signal);
			if (plan.kind === "not-sandboxed") {
				return { content: [{ type: "text", text: plan.reason }], details: plan };
			}
			if (plan.kind === "already-allowed") {
				return {
					content: [
						{
							type: "text",
							text: `Private/VPN CIDR range(s) already allowed in sandbox "${plan.environmentName}": ${plan.allowedCidrs.join(", ")}.`,
						},
					],
					details: plan,
				};
			}
			onUpdate?.({
				content: [
					{
						type: "text",
						text: `Waiting for user approval to allow private/VPN CIDR range(s) ${plan.missingCidrs.join(", ")} in sandbox "${plan.environmentName}".`,
					},
				],
				details: {
					stage: "approval",
					cidrs: plan.missingCidrs,
					reason: typed.reason,
					environmentName: plan.environmentName,
				},
			});
			const choice = await ask(
				ctx.sessionManager.getSessionId(),
				toolCallId,
				plan,
				typed.reason,
				signal,
			);
			if (signal?.aborted) {
				throw new Error("Stopped; sandbox private CIDR list was not changed.");
			}
			const scope = privateCidrScopeForChoice(choice);
			if (!scope) {
				return {
					content: [
						{
							type: "text",
							text: `User denied sandbox private/VPN CIDR access to ${plan.missingCidrs.join(", ")}. Do not retry those ranges.`,
						},
					],
					details: {
						approved: false,
						scope: "denied",
						deniedCidrs: plan.missingCidrs,
					},
				};
			}
			const result = await host.approvePrivateCidrs(workspaceId, plan.missingCidrs, scope, signal);
			return {
				content: [
					{
						type: "text",
						text: `Approved (${result.scope}) for sandbox "${plan.environmentName}": ${result.addedCidrs.join(", ") || plan.missingCidrs.join(", ")}. Proxy private CIDRs reloaded live.`,
					},
				],
				details: result,
			};
		},
	};
}

export function sandboxToolsExtension(pi: ExtensionAPI): void {
	pi.registerTool(createSandboxRequestNetworkTool());
	pi.registerTool(createSandboxRequestPrivateCidrTool());
	pi.registerTool(createSandboxListLinksTool());
	pi.registerTool(createSandboxRequestServiceLinkTool());
}
