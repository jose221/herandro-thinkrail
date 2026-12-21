---
id: submodule-server-ssh
type: submodule-design
status: active
title: ssh — host-side SSH broker & local tunnels
parent: module-server
depends-on: [module-contracts, submodule-server-subprocess]
tags: [ssh, tunnels, security]
---

## Responsibility

Manage host-owned SSH targets, secret isolation, policy-gated remote command execution, and
auto-reconnecting local port-forwarding bridges (tunnels) + SOCKS5 proxies for ThinkRail UI and Pi
actions. The agent only ever sees host aliases and redacted, bounded command output; credentials and
key files stay on the host.

## Boundary

- **Owns:** host configuration persistence (`~/.thinkrail/ssh/hosts.json`), OS keychain / secret
  storage (`thinkrail-ssh`), `SSH_ASKPASS` credential injection, host-key fingerprint pinning
  (`known_hosts`), `readonly` / `ask` / `auto` execution policies, output secret redaction,
  loopback-bound local port-forwarding and SOCKS5 tunnel supervision, and the bounded audit log
  (`~/.thinkrail/ssh/audit.jsonl`).
- **Public surface (barrel):** `buildSshInvocation`, `execOnHost`, `testHost`, `checkReadonlyCommand`,
  `isSafeAllowEntry`, `READONLY_PREFIXES`, `validateCommandShape`, `redactOutput`,
  `defaultSecretStore`, `fileSecretStore`, `appendSshAudit`, `clearSshAudit`, `deleteSshHost`, `findSshHost`,
  `listSshAudit`, `listSshHosts`, `requireSshHost`, `saveSshHost`, `secretStore`,
  `setSecretStoreForTests`, `listTunnelStatus`, `startTunnel`, `stopAllTunnels`, `stopTunnel`,
  `tunnelArgs`.
- **Allowed deps:** `contracts`, `persistence`, `subprocess`, and Node/Bun APIs.
- **Forbidden:** exposing passwords, passphrases, or private keys to the UI or agent; forwarding
  `ssh-agent` (`ForwardAgent=no`); binding tunnel ports to non-loopback interfaces; importing web,
  host, or agent modules.

## Get right

- Secrets are stored write-only in the OS keychain (macOS Keychain via `security -i`, Linux Secret
  Service via `secret-tool`, or `0o600` file fallback) and passed to `ssh` exclusively through a
  private `SSH_ASKPASS` helper and child-only environment variable (`TR_SSH_SECRET`), never in argv
  or prompt context.
- Every `execOnHost` call validates command shape, enforces the host's `policy` when `source === "agent"`,
  redacts sensitive patterns and stored secrets from stdout/stderr, bounds output size and runtime,
  and appends an audit entry.
- `readonly` rejects all shell metacharacters, redirections, command substitutions, path traversal
  (`..`), and non-allow-listed commands or pipe filters.
- Tunnels always bind to `127.0.0.1`, reject local port collisions across saved hosts and active
  listeners, and stop cleanly on host shutdown via `stopAllTunnels()`.
