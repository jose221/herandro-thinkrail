import type {
	AgentToolResult,
	ExtensionAPI,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { SandboxAllowScope } from "@thinkrail/contracts";
import { type Static, Type } from "typebox";
import { selectForToolCall } from "./webUiContext";
import { workspaceIdAt } from "./workspaceTools";

export const SANDBOX_REQUEST_NETWORK_TOOL_NAME = "sandbox_request_network";
export const ALLOW_TEMPORARY_CHOICE = "Allow temporarily (until sandbox stops)";
export const ALLOW_PROJECT_CHOICE = "Allow for this project";
export const ALLOW_GLOBAL_CHOICE = "Allow globally";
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
}

export type AskToAllowSandboxNetwork = (
	sessionId: string,
	toolCallId: string,
	plan: Extract<SandboxNetworkPlan, { kind: "needs-approval" }>,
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

export function sandboxToolsExtension(pi: ExtensionAPI): void {
	pi.registerTool(createSandboxRequestNetworkTool());
}
