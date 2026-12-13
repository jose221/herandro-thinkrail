import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { SSH_LIMITS } from "@thinkrail/contracts";
import { Type } from "typebox";
import { execOnHost, listSshHosts, listTunnelStatus, startTunnel, stopTunnel } from "../ssh";
import { publishToolReveal } from "./toolReveal";
import { workspaceIdAt } from "./workspaceTools";

const EmptySchema = Type.Object({});
const ExecSchema = Type.Object({
	alias: Type.String({
		minLength: 1,
		maxLength: SSH_LIMITS.alias,
		description: "Configured SSH host alias from ssh_list_hosts.",
	}),
	command: Type.String({
		minLength: 1,
		maxLength: SSH_LIMITS.commandChars,
		description: "Single remote command to run on the host.",
	}),
	timeoutMs: Type.Optional(Type.Integer({ minimum: 1_000, maximum: SSH_LIMITS.timeoutMs })),
});
const TunnelSchema = Type.Object({
	alias: Type.String({
		minLength: 1,
		maxLength: SSH_LIMITS.alias,
		description: "Configured SSH host alias from ssh_list_hosts.",
	}),
});

function json(value: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
		details: value,
	};
}

function revealSsh(cwd: string): void {
	try {
		publishToolReveal({ tool: "ssh", workspaceId: workspaceIdAt(cwd) });
	} catch {
		// ssh hosts are host-global; allow calls even outside a worktree
	}
}

export function sshToolsExtension(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "ssh_list_hosts",
		label: "List SSH Hosts",
		description:
			"List configured SSH host aliases, their execution policies, and local port-forwarding bridges. Never returns passwords, passphrases, or key paths.",
		parameters: EmptySchema,
		async execute(_id, _params, _signal, _onUpdate, ctx) {
			revealSsh(ctx.cwd);
			const tunnels = new Map(listTunnelStatus().map((item) => [item.hostId, item.state]));
			return json(
				listSshHosts().map((host) => ({
					alias: host.alias,
					policy: host.policy,
					allowAgentTunnels: host.allowAgentTunnels,
					forwards: host.forwards.map((f) => ({
						localPort: f.localPort,
						remoteHost: f.remoteHost,
						remotePort: f.remotePort,
						...(f.label ? { label: f.label } : {}),
					})),
					...(host.socksPort ? { socksPort: host.socksPort } : {}),
					tunnelState: tunnels.get(host.id) ?? "stopped",
				})),
			);
		},
	});

	pi.registerTool({
		name: "ssh_exec",
		label: "SSH Execute",
		description:
			"Execute a single command on a configured SSH host by alias. Credentials stay in the host keychain; commands are gated by the host policy (readonly, ask, or auto), audited, and redacted.",
		parameters: ExecSchema,
		async execute(_id, params, signal, _onUpdate, ctx) {
			revealSsh(ctx.cwd);
			const result = await execOnHost({
				host: params.alias,
				command: params.command,
				source: "agent",
				...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
				...(signal ? { signal } : {}),
				approve: async ({ alias, command }) => {
					if (!ctx.hasUI) return false;
					return ctx.ui.confirm(`SSH command on "${alias}"`, command);
				},
			});
			return json({
				alias: result.alias,
				exitCode: result.exitCode,
				stdout: result.stdout,
				stderr: result.stderr,
				truncated: result.truncated,
				timedOut: result.timedOut,
				redactions: result.redactions,
				durationMs: result.durationMs,
			});
		},
	});

	pi.registerTool({
		name: "ssh_tunnel_status",
		label: "SSH Tunnel Status",
		description: "List configured SSH port-forwarding bridges and SOCKS5 proxies with their state.",
		parameters: EmptySchema,
		async execute(_id, _params, _signal, _onUpdate, ctx) {
			revealSsh(ctx.cwd);
			return json(
				listTunnelStatus().map((item) => ({
					alias: item.alias,
					state: item.state,
					forwards: item.forwards,
					...(item.socksPort ? { socksPort: item.socksPort } : {}),
					...(item.lastError ? { lastError: item.lastError } : {}),
				})),
			);
		},
	});

	pi.registerTool({
		name: "ssh_tunnel_start",
		label: "Start SSH Tunnel",
		description:
			"Start a host's loopback-bound local port-forwarding bridges (only when allowAgentTunnels is enabled for that host).",
		parameters: TunnelSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealSsh(ctx.cwd);
			const status = await startTunnel(params.alias, "agent");
			return json({
				alias: status.alias,
				state: status.state,
				forwards: status.forwards,
				...(status.socksPort ? { socksPort: status.socksPort } : {}),
				...(status.lastError ? { lastError: status.lastError } : {}),
			});
		},
	});

	pi.registerTool({
		name: "ssh_tunnel_stop",
		label: "Stop SSH Tunnel",
		description:
			"Stop a host's local port-forwarding bridges (only when allowAgentTunnels is enabled for that host).",
		parameters: TunnelSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealSsh(ctx.cwd);
			const status = await stopTunnel(params.alias, "agent");
			return json({
				alias: status.alias,
				state: status.state,
			});
		},
	});
}
