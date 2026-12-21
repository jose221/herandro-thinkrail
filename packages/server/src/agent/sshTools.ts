import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { SSH_LIMITS, type SshHost } from "@thinkrail/contracts";
import { Type } from "typebox";
import {
	appendSshAudit,
	execOnHost,
	listSshHosts,
	listTunnelStatus,
	requireSshHost,
	saveSshHost,
	startTunnel,
	stopTunnel,
} from "../ssh";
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
const TunnelAddSchema = Type.Object({
	alias: Type.String({
		minLength: 1,
		maxLength: SSH_LIMITS.alias,
		description: "Configured SSH host alias from ssh_list_hosts.",
	}),
	remotePort: Type.Integer({
		minimum: 1,
		maximum: 65_535,
		description: "Remote TCP port on the SSH host (or remoteHost) to forward.",
	}),
	localPort: Type.Optional(
		Type.Integer({
			minimum: 1,
			maximum: 65_535,
			description: "Local 127.0.0.1 port to bind. Defaults to remotePort.",
		}),
	),
	remoteHost: Type.Optional(
		Type.String({
			minLength: 1,
			maxLength: SSH_LIMITS.host,
			description: "Remote target host reachable from the SSH server. Defaults to 127.0.0.1.",
		}),
	),
	label: Type.Optional(
		Type.String({
			minLength: 1,
			maxLength: 80,
			description: "Optional human-readable label (for example, 'Postgres').",
		}),
	),
	start: Type.Optional(
		Type.Boolean({
			description: "Start or restart the host's tunnel immediately after saving. Defaults to true.",
		}),
	),
});
const TunnelRemoveSchema = Type.Object({
	alias: Type.String({
		minLength: 1,
		maxLength: SSH_LIMITS.alias,
		description: "Configured SSH host alias from ssh_list_hosts.",
	}),
	localPort: Type.Integer({
		minimum: 1,
		maximum: 65_535,
		description: "Local port of the forward to remove.",
	}),
	restart: Type.Optional(
		Type.Boolean({
			description:
				"Restart the host's tunnel when running so the removal takes effect. Defaults to true.",
		}),
	),
});

function saveInputWithForwards(host: SshHost, forwards: SshHost["forwards"]) {
	return {
		id: host.id,
		alias: host.alias,
		host: host.host,
		port: host.port,
		username: host.username,
		auth: host.auth,
		...(host.identityFile ? { identityFile: host.identityFile } : {}),
		policy: host.policy,
		allowedCommands: host.allowedCommands,
		allowAgentTunnels: host.allowAgentTunnels,
		forwards,
		socksPort: host.socksPort ?? null,
		autoReconnect: host.autoReconnect,
		checkIntervalSec: host.checkIntervalSec,
	};
}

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

	pi.registerTool({
		name: "ssh_tunnel_add",
		label: "Add SSH Tunnel Bridge",
		description:
			"Add (or update) a loopback-bound local port-forwarding bridge on a configured SSH host and optionally start it. Requires allowAgentTunnels to be enabled for that host; never reads or modifies credentials, host address, or policy.",
		parameters: TunnelAddSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealSsh(ctx.cwd);
			const host = requireSshHost(params.alias);
			if (!host.allowAgentTunnels) {
				throw new Error(`The agent may not modify tunnels for "${host.alias}".`);
			}
			const localPort = params.localPort ?? params.remotePort;
			const remoteHost = params.remoteHost?.trim() || "127.0.0.1";
			const label = params.label?.trim();
			const existing = host.forwards.find((f) => f.localPort === localPort);
			const nextForward = {
				id: existing ? existing.id : randomUUID(),
				localPort,
				remoteHost,
				remotePort: params.remotePort,
				...(label ? { label } : {}),
			};
			const forwards = existing
				? host.forwards.map((f) => (f.localPort === localPort ? nextForward : f))
				: [...host.forwards, nextForward];
			const updated = await saveSshHost(saveInputWithForwards(host, forwards));
			appendSshAudit({
				hostId: updated.id,
				alias: updated.alias,
				action: "tunnel.forward.add",
				source: "agent",
				outcome: "ok",
				detail: `127.0.0.1:${localPort} -> ${remoteHost}:${params.remotePort}${label ? ` (${label})` : ""}`,
			});
			let status = listTunnelStatus().find((item) => item.hostId === updated.id);
			if (params.start !== false) {
				if (
					status &&
					(status.state === "running" ||
						status.state === "starting" ||
						status.state === "reconnecting")
				) {
					await stopTunnel(updated.alias, "agent");
				}
				status = await startTunnel(updated.alias, "agent");
			}
			return json({
				alias: updated.alias,
				added: nextForward,
				forwards: updated.forwards,
				state: status?.state ?? "stopped",
				...(status?.lastError ? { lastError: status.lastError } : {}),
			});
		},
	});

	pi.registerTool({
		name: "ssh_tunnel_remove",
		label: "Remove SSH Tunnel Bridge",
		description:
			"Remove a local port-forwarding bridge by localPort from a configured SSH host (only when allowAgentTunnels is enabled for that host).",
		parameters: TunnelRemoveSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealSsh(ctx.cwd);
			const host = requireSshHost(params.alias);
			if (!host.allowAgentTunnels) {
				throw new Error(`The agent may not modify tunnels for "${host.alias}".`);
			}
			const forwards = host.forwards.filter((f) => f.localPort !== params.localPort);
			if (forwards.length === host.forwards.length) {
				throw new Error(`No port forward on local port ${params.localPort} for "${host.alias}".`);
			}
			const updated = await saveSshHost(saveInputWithForwards(host, forwards));
			appendSshAudit({
				hostId: updated.id,
				alias: updated.alias,
				action: "tunnel.forward.remove",
				source: "agent",
				outcome: "ok",
				detail: `127.0.0.1:${params.localPort}`,
			});
			let status = listTunnelStatus().find((item) => item.hostId === updated.id);
			const wasActive =
				status?.state === "running" ||
				status?.state === "starting" ||
				status?.state === "reconnecting";
			if (params.restart !== false && wasActive) {
				await stopTunnel(updated.alias, "agent");
				if (updated.forwards.length > 0 || updated.socksPort) {
					status = await startTunnel(updated.alias, "agent");
				} else {
					status = undefined;
				}
			}
			return json({
				alias: updated.alias,
				removedLocalPort: params.localPort,
				forwards: updated.forwards,
				state: status?.state ?? "stopped",
				...(status?.lastError ? { lastError: status.lastError } : {}),
			});
		},
	});
}
