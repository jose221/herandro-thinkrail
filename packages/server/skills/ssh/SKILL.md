---
name: ssh
description: Run commands on configured remote servers by alias and manage loopback-bound local SSH tunnels without ever accessing passwords or private keys.
---

# SSH & Tunnels

Use the `ssh_*` tools whenever you need to inspect or operate a configured remote server (VPS, staging, production) or open a local port-forwarding bridge.

## Tools

- `ssh_list_hosts`: discover configured host aliases, their policy (`readonly`, `ask`, `auto`), and configured local port forwards / SOCKS5 proxies.
- `ssh_exec(alias, command, timeoutMs?)`: run a single command on a host by alias.
- `ssh_tunnel_status`: check active local port-forwarding bridges.
- `ssh_tunnel_start(alias)` / `ssh_tunnel_stop(alias)`: start or stop local bridges when `allowAgentTunnels` is enabled for that host.

## Rules

1. **Never ask the user to paste passwords, passphrases, or private keys in chat.** Tell them to add or edit the host in the **SSH & Tunnels** panel, which stores secrets in the OS keychain.
2. **Respect host policies:**
   - `readonly`: only allow-listed inspection commands (`docker ps`, `docker logs`, `journalctl`, `systemctl status`, `df`, `free`, etc.) without shell chaining (`;`, `&&`, `>`, `$()`, `..`).
   - `ask`: ThinkRail asks the user to confirm each command before running. Keep commands concise and clear.
   - `auto`: runs immediately on trusted hosts; still avoid destructive actions unless requested.
3. **Output is redacted and bounded:** secrets matching known patterns or stored credentials are replaced with `[REDACTED]`. Do not try to circumvent redaction.
