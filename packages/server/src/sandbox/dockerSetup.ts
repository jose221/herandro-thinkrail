import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type {
	SandboxEngineInstallState,
	SandboxEnginePlatform,
	SandboxEngineStatus,
} from "@thinkrail/contracts";

export interface DockerInstallMetadata {
	platform: SandboxEnginePlatform;
	binaryPath?: string;
	state: SandboxEngineInstallState;
	installCommand: string;
	installMethodLabel: string;
	canInstall: boolean;
	canStartDaemon: boolean;
	downloadUrl: string;
}

export interface DockerActionOutcome {
	ok: boolean;
	output: string;
}

export function currentPlatform(raw: NodeJS.Platform = process.platform): SandboxEnginePlatform {
	if (raw === "darwin") return "darwin";
	if (raw === "win32") return "win32";
	return "linux";
}

function extraPathEntries(platform: SandboxEnginePlatform, home: string): string[] {
	if (platform === "darwin") {
		return [
			"/opt/homebrew/bin",
			"/opt/homebrew/sbin",
			"/usr/local/bin",
			"/usr/local/sbin",
			"/Applications/Docker.app/Contents/Resources/bin",
			join(home, ".orbstack", "bin"),
			join(home, ".rd", "bin"),
			join(home, ".docker", "bin"),
			"/usr/bin",
			"/bin",
			"/usr/sbin",
			"/sbin",
		];
	}
	if (platform === "win32") {
		const programFiles = process.env.ProgramFiles || "C:\\Program Files";
		const localAppData = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
		return [
			join(programFiles, "Docker", "Docker", "resources", "bin"),
			join(localAppData, "Docker", "Docker", "resources", "bin"),
		];
	}
	return [
		"/usr/local/bin",
		"/usr/bin",
		"/bin",
		"/snap/bin",
		join(home, ".docker", "bin"),
		join(home, ".local", "bin"),
	];
}

export function augmentedDockerPath(
	currentPath = process.env.PATH ?? "",
	platform: SandboxEnginePlatform = currentPlatform(),
	home = homedir(),
): string {
	const existing = currentPath.split(delimiter).filter(Boolean);
	const merged: string[] = [];
	const seen = new Set<string>();
	for (const dir of [...existing, ...extraPathEntries(platform, home)]) {
		if (!dir || seen.has(dir)) continue;
		seen.add(dir);
		merged.push(dir);
	}
	return merged.join(delimiter);
}

function isUnixSocket(socketPath: string): boolean {
	try {
		return statSync(socketPath).isSocket();
	} catch {
		return false;
	}
}

export function resolveLiveDockerSocketHost(
	platform: SandboxEnginePlatform = currentPlatform(),
	home = homedir(),
	checkSocket: (path: string) => boolean = isUnixSocket,
): string | undefined {
	if (platform === "win32") return undefined;
	const candidates =
		platform === "darwin"
			? [
					join(home, ".docker", "run", "docker.sock"),
					join(home, ".colima", "default", "docker.sock"),
					join(home, ".colima", "docker.sock"),
					join(home, ".orbstack", "run", "docker.sock"),
					join(home, ".rd", "docker.sock"),
					"/var/run/docker.sock",
				]
			: [
					"/var/run/docker.sock",
					join(home, ".docker", "desktop", "docker.sock"),
					join(home, ".colima", "default", "docker.sock"),
				];
	for (const candidate of candidates) {
		if (checkSocket(candidate)) return `unix://${candidate}`;
	}
	return undefined;
}

export function resolveDockerHost(
	baseEnv: Record<string, string | undefined> = process.env,
	platform: SandboxEnginePlatform = currentPlatform(),
): string | undefined {
	return baseEnv.DOCKER_HOST || resolveLiveDockerSocketHost(platform);
}

export function dockerSpawnEnv(
	baseEnv: Record<string, string | undefined> = process.env,
	platform: SandboxEnginePlatform = currentPlatform(),
): Record<string, string | undefined> {
	const dockerHost = resolveDockerHost(baseEnv, platform);
	return {
		...baseEnv,
		PATH: augmentedDockerPath(baseEnv.PATH ?? "", platform),
		...(dockerHost ? { DOCKER_HOST: dockerHost } : {}),
	};
}

function resolveCommand(
	name: string,
	platform: SandboxEnginePlatform = currentPlatform(),
): string | null {
	const pathValue = augmentedDockerPath(process.env.PATH ?? "", platform);
	const found = Bun.which(name, { PATH: pathValue });
	if (found) return found;
	if (platform === "darwin" && name === "docker") {
		for (const candidate of [
			"/opt/homebrew/bin/docker",
			"/usr/local/bin/docker",
			"/Applications/Docker.app/Contents/Resources/bin/docker",
			join(homedir(), ".orbstack", "bin", "docker"),
			join(homedir(), ".rd", "bin", "docker"),
			join(homedir(), ".docker", "bin", "docker"),
		]) {
			if (existsSync(candidate)) return candidate;
		}
	}
	if (platform === "win32" && name === "docker") {
		const programFiles = process.env.ProgramFiles || "C:\\Program Files";
		const candidate = join(programFiles, "Docker", "Docker", "resources", "bin", "docker.exe");
		if (existsSync(candidate)) return candidate;
	}
	if (platform === "linux" && name === "docker") {
		for (const candidate of ["/usr/bin/docker", "/usr/local/bin/docker", "/snap/bin/docker"]) {
			if (existsSync(candidate)) return candidate;
		}
	}
	return null;
}

export function resolveDockerBinary(): string | null {
	return resolveCommand("docker");
}

function macDockerDownloadUrl(arch = process.arch): string {
	return arch === "arm64"
		? "https://desktop.docker.com/mac/main/arm64/Docker.dmg"
		: "https://desktop.docker.com/mac/main/amd64/Docker.dmg";
}

function windowsDockerDownloadUrl(arch = process.arch): string {
	return arch === "arm64"
		? "https://desktop.docker.com/win/main/arm64/Docker%20Desktop%20Installer.exe"
		: "https://desktop.docker.com/win/main/amd64/Docker%20Desktop%20Installer.exe";
}

function windowsDockerDesktopExe(): string | null {
	const programFiles = process.env.ProgramFiles || "C:\\Program Files";
	const candidate = join(programFiles, "Docker", "Docker", "Docker Desktop.exe");
	return existsSync(candidate) ? candidate : null;
}

function hasMacRuntimeApp(): string | null {
	for (const appPath of [
		"/Applications/Docker.app",
		"/Applications/OrbStack.app",
		"/Applications/Rancher Desktop.app",
	]) {
		if (existsSync(appPath)) return appPath;
	}
	return null;
}

function hasStartableDaemon(platform: SandboxEnginePlatform, binaryPath: string | null): boolean {
	if (!binaryPath) return false;
	if (platform === "darwin") {
		return Boolean(
			resolveCommand("colima", "darwin") ||
				resolveCommand("orbctl", "darwin") ||
				hasMacRuntimeApp(),
		);
	}
	if (platform === "win32") {
		return Boolean(windowsDockerDesktopExe());
	}
	return Boolean(
		resolveCommand("colima", "linux") ||
			(resolveCommand("systemctl", "linux") &&
				(process.getuid?.() === 0 ||
					resolveCommand("pkexec", "linux") ||
					resolveCommand("sudo", "linux"))),
	);
}

export function inspectDockerMetadata(
	available: boolean,
	binaryPath: string | null,
	platform: SandboxEnginePlatform = currentPlatform(),
): DockerInstallMetadata {
	const state: SandboxEngineInstallState = available
		? "ready"
		: binaryPath
			? "daemon-stopped"
			: "missing";

	if (platform === "darwin") {
		const hasBrew = Boolean(resolveCommand("brew", "darwin"));
		const downloadUrl = macDockerDownloadUrl();
		return {
			platform,
			...(binaryPath ? { binaryPath } : {}),
			state,
			installCommand: hasBrew
				? "brew install docker colima && colima start"
				: `curl -fsSL ${downloadUrl} -o /tmp/Docker.dmg && hdiutil attach /tmp/Docker.dmg`,
			installMethodLabel: hasBrew ? "Homebrew (Docker + Colima)" : "Docker Desktop (.dmg)",
			canInstall: true,
			canStartDaemon: hasStartableDaemon("darwin", binaryPath),
			downloadUrl,
		};
	}

	if (platform === "win32") {
		const hasWinget = Boolean(resolveCommand("winget", "win32"));
		const downloadUrl = windowsDockerDownloadUrl();
		return {
			platform,
			...(binaryPath ? { binaryPath } : {}),
			state,
			installCommand: hasWinget
				? "winget install -e --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements"
				: downloadUrl,
			installMethodLabel: hasWinget ? "winget (Docker Desktop)" : "Docker Desktop (.exe)",
			canInstall: true,
			canStartDaemon: hasStartableDaemon("win32", binaryPath),
			downloadUrl,
		};
	}

	const hasPkexec = Boolean(resolveCommand("pkexec", "linux"));
	const isRoot = process.getuid?.() === 0;
	return {
		platform: "linux",
		...(binaryPath ? { binaryPath } : {}),
		state,
		installCommand:
			"curl -fsSL https://get.docker.com | sudo sh && sudo systemctl enable --now docker",
		installMethodLabel: "Docker Engine (get.docker.com)",
		canInstall: hasPkexec || isRoot,
		canStartDaemon: hasStartableDaemon("linux", binaryPath),
		downloadUrl: "https://docs.docker.com/engine/install/",
	};
}

export function buildDockerEngineStatus(
	base: Pick<SandboxEngineStatus, "kind" | "available" | "version" | "detail">,
	binaryPath: string | null = resolveDockerBinary(),
	platform: SandboxEnginePlatform = currentPlatform(),
): SandboxEngineStatus {
	const meta = inspectDockerMetadata(base.available, binaryPath, platform);
	return {
		...base,
		...meta,
	};
}

async function runSetupCommand(
	args: string[],
	timeoutMs = 300_000,
	extraEnv?: Record<string, string | undefined>,
): Promise<{ ok: boolean; output: string; code: number }> {
	let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
	try {
		proc = Bun.spawn(args, {
			stdout: "pipe",
			stderr: "pipe",
			env: dockerSpawnEnv(extraEnv ? { ...process.env, ...extraEnv } : process.env),
		});
	} catch (error) {
		return {
			ok: false,
			output: error instanceof Error ? error.message : String(error),
			code: -1,
		};
	}
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		try {
			proc.kill();
		} catch {
			// Ignore kill errors after natural exit.
		}
	}, timeoutMs);
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	clearTimeout(timer);
	const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");
	if (timedOut) {
		return {
			ok: false,
			output: combined ? `${combined}\nCommand timed out.` : "Command timed out.",
			code: -1,
		};
	}
	return { ok: code === 0, output: combined, code };
}

async function waitForDockerReady(timeoutMs = 45_000): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const bin = resolveDockerBinary();
		if (bin) {
			const res = await runSetupCommand([bin, "version", "--format", "{{.Server.Version}}"], 5_000);
			if (res.ok) return true;
		}
		await Bun.sleep(1500);
	}
	return false;
}

let pendingSetup: Promise<DockerActionOutcome> | null = null;

async function withSetupLock(
	work: () => Promise<DockerActionOutcome>,
): Promise<DockerActionOutcome> {
	if (pendingSetup) return pendingSetup;
	pendingSetup = work().finally(() => {
		pendingSetup = null;
	});
	return pendingSetup;
}

export function friendlyDaemonStoppedMessage(
	rawDetail?: string,
	headlessOutput?: string,
	platform: SandboxEnginePlatform = currentPlatform(),
): string {
	const isRawSocketError =
		!rawDetail ||
		/docker\.sock|dockerDesktopLinuxEngine|connect:\s*no such file|Cannot connect to the Docker daemon|Is the docker daemon running/i.test(
			rawDetail,
		);
	if (headlessOutput?.trim() && !/docker\.sock|connect:\s*no such file/i.test(headlessOutput)) {
		return headlessOutput.trim();
	}
	if (!isRawSocketError && rawDetail) {
		return rawDetail;
	}
	if (platform === "darwin") {
		return "Docker daemon is not running (Docker Desktop was not opened automatically). Open Docker Desktop or click Start Docker in Settings › Sandbox — or install Colima for automatic background startup.";
	}
	if (platform === "linux") {
		return "Docker daemon is not running. Start it with `sudo systemctl start docker` or click Start Docker in Settings › Sandbox — or install Colima for automatic background startup.";
	}
	return "Docker daemon is not running (Docker Desktop was not opened automatically). Open Docker Desktop or click Start Docker in Settings › Sandbox.";
}

export function startHeadlessDockerDaemon(): Promise<DockerActionOutcome> {
	return withSetupLock(async () => {
		const platform = currentPlatform();
		const outputs: string[] = [];

		if (platform === "darwin") {
			const colima = resolveCommand("colima", "darwin");
			if (colima) {
				const started = await runSetupCommand([colima, "start"], 180_000);
				if (started.output) outputs.push(started.output);
				const ready = await waitForDockerReady(20_000);
				if (ready) return { ok: true, output: outputs.join("\n") };
			}
			const orbctl = resolveCommand("orbctl", "darwin");
			if (orbctl) {
				const started = await runSetupCommand([orbctl, "start"], 60_000);
				if (started.output) outputs.push(started.output);
				const ready = await waitForDockerReady(20_000);
				if (ready) return { ok: true, output: outputs.join("\n") };
			}
			return {
				ok: false,
				output: friendlyDaemonStoppedMessage(undefined, outputs.join("\n"), "darwin"),
			};
		}

		if (platform === "linux") {
			const colima = resolveCommand("colima", "linux");
			if (colima) {
				const started = await runSetupCommand([colima, "start"], 180_000);
				if (started.output) outputs.push(started.output);
				const ready = await waitForDockerReady(20_000);
				if (ready) return { ok: true, output: outputs.join("\n") };
			}
			const systemctl = resolveCommand("systemctl", "linux");
			if (systemctl) {
				const userDocker = await runSetupCommand([systemctl, "--user", "start", "docker"], 20_000);
				if (userDocker.ok && (await waitForDockerReady(15_000))) {
					return { ok: true, output: userDocker.output };
				}
				const isRoot = process.getuid?.() === 0;
				if (isRoot) {
					const started = await runSetupCommand([systemctl, "start", "docker"], 60_000);
					if (started.output) outputs.push(started.output);
					if (started.ok && (await waitForDockerReady(15_000))) {
						return { ok: true, output: outputs.join("\n") };
					}
				} else {
					const sudo = resolveCommand("sudo", "linux");
					if (sudo) {
						const started = await runSetupCommand(
							[sudo, "-n", systemctl, "start", "docker"],
							30_000,
						);
						if (started.ok && (await waitForDockerReady(15_000))) {
							return { ok: true, output: started.output };
						}
					}
				}
			}
			return {
				ok: false,
				output: friendlyDaemonStoppedMessage(undefined, outputs.join("\n"), "linux"),
			};
		}

		return {
			ok: false,
			output: friendlyDaemonStoppedMessage(undefined, undefined, "win32"),
		};
	});
}

export function startDockerEngineDaemon(): Promise<DockerActionOutcome> {
	return withSetupLock(async () => {
		const platform = currentPlatform();
		const outputs: string[] = [];

		if (platform === "darwin") {
			const colima = resolveCommand("colima", "darwin");
			const orbctl = resolveCommand("orbctl", "darwin");
			const runtimeApp = hasMacRuntimeApp();
			if (colima) {
				const started = await runSetupCommand([colima, "start"], 180_000);
				if (started.output) outputs.push(started.output);
				const dockerBin = resolveDockerBinary();
				if (dockerBin) {
					await runSetupCommand([dockerBin, "context", "use", "colima"], 10_000);
				}
				const ready = await waitForDockerReady(20_000);
				if (ready) return { ok: true, output: outputs.join("\n") };
			}
			if (orbctl) {
				const started = await runSetupCommand([orbctl, "start"], 60_000);
				if (started.output) outputs.push(started.output);
				const ready = await waitForDockerReady(20_000);
				if (ready) return { ok: true, output: outputs.join("\n") };
			}
			if (runtimeApp) {
				const opened = await runSetupCommand(["open", "-a", runtimeApp], 15_000);
				if (opened.output) outputs.push(opened.output);
				const ready = await waitForDockerReady(45_000);
				if (ready) return { ok: true, output: outputs.join("\n") };
				return {
					ok: false,
					output:
						outputs.join("\n") ||
						`${runtimeApp} was launched, but the Docker daemon did not become ready within 45s. Complete any first-run prompt and click Refresh.`,
				};
			}
			return {
				ok: false,
				output: "No Docker daemon manager (Docker Desktop, OrbStack, or Colima) was found.",
			};
		}

		if (platform === "win32") {
			const exe = windowsDockerDesktopExe();
			if (!exe) {
				return { ok: false, output: "Docker Desktop.exe was not found in Program Files." };
			}
			try {
				Bun.spawn([exe], { stdout: "ignore", stderr: "ignore", detached: true });
			} catch (error) {
				return {
					ok: false,
					output: error instanceof Error ? error.message : String(error),
				};
			}
			const ready = await waitForDockerReady(60_000);
			return {
				ok: ready,
				output: ready
					? "Docker Desktop started."
					: "Docker Desktop was launched, but the engine is still initializing. Click Refresh in a moment.",
			};
		}

		const systemctl = resolveCommand("systemctl", "linux");
		if (!systemctl) {
			return { ok: false, output: "systemctl is not available on this host." };
		}
		const userDesktop = await runSetupCommand(
			[systemctl, "--user", "start", "docker-desktop"],
			20_000,
		);
		if (userDesktop.ok && (await waitForDockerReady(25_000))) {
			return { ok: true, output: userDesktop.output };
		}
		const isRoot = process.getuid?.() === 0;
		const pkexec = resolveCommand("pkexec", "linux");
		if (!isRoot && !pkexec) {
			return {
				ok: false,
				output: "Run `sudo systemctl start docker` to start the Docker daemon.",
			};
		}
		const cmd =
			pkexec && !isRoot ? [pkexec, systemctl, "start", "docker"] : [systemctl, "start", "docker"];
		const started = await runSetupCommand(cmd, 60_000);
		if (started.output) outputs.push(started.output);
		const ready = started.ok && (await waitForDockerReady(15_000));
		return { ok: ready, output: outputs.join("\n") };
	});
}

async function installOnMacOs(): Promise<DockerActionOutcome> {
	const outputs: string[] = [];
	const brew = resolveCommand("brew", "darwin");

	if (brew) {
		const brewEnv = {
			HOMEBREW_NO_AUTO_UPDATE: "1",
			PATH: augmentedDockerPath(`${dirname(brew)}:${process.env.PATH ?? ""}`, "darwin"),
		};
		const installRes = await runSetupCommand(
			[brew, "install", "docker", "colima"],
			480_000,
			brewEnv,
		);
		if (installRes.output) outputs.push(installRes.output);
		if (installRes.ok) {
			const colima = resolveCommand("colima", "darwin") ?? join(dirname(brew), "colima");
			const startRes = await runSetupCommand([colima, "start"], 240_000, brewEnv);
			if (startRes.output) outputs.push(startRes.output);
			const dockerBin = resolveDockerBinary() ?? join(dirname(brew), "docker");
			await runSetupCommand([dockerBin, "context", "use", "colima"], 10_000, brewEnv);
			const ready = await waitForDockerReady(25_000);
			return {
				ok: ready,
				output: outputs.join("\n"),
			};
		}
		return {
			ok: false,
			output: outputs.join("\n") || "Homebrew installation of Docker and Colima failed.",
		};
	}

	const url = macDockerDownloadUrl();
	const tempDir = mkdtempSync(join(tmpdir(), "thinkrail-docker-dmg-"));
	const dmgPath = join(tempDir, "Docker.dmg");
	const mountDir = join(tempDir, "mnt");
	let attached = false;
	try {
		const download = await runSetupCommand(
			["curl", "-fL", "--silent", "--show-error", url, "-o", dmgPath],
			480_000,
		);
		if (!download.ok) {
			return { ok: false, output: download.output || "Failed to download Docker Desktop DMG." };
		}
		const attach = await runSetupCommand(
			["hdiutil", "attach", dmgPath, "-mountpoint", mountDir, "-nobrowse", "-quiet"],
			60_000,
		);
		if (!attach.ok) {
			return { ok: false, output: attach.output || "Failed to mount Docker.dmg." };
		}
		attached = true;
		const appSrc = join(mountDir, "Docker.app");
		if (!existsSync(appSrc)) {
			return { ok: false, output: "Docker.app was not found inside the downloaded DMG." };
		}
		const copy = await runSetupCommand(["ditto", appSrc, "/Applications/Docker.app"], 120_000);
		if (!copy.ok) {
			return {
				ok: false,
				output:
					copy.output ||
					"Could not copy Docker.app into /Applications. Download Docker Desktop manually and drag it to Applications.",
			};
		}
		await runSetupCommand(["open", "-a", "/Applications/Docker.app"], 15_000);
		const ready = await waitForDockerReady(35_000);
		return {
			ok: ready,
			output: ready
				? "Docker Desktop was installed to /Applications/Docker.app and started."
				: "Docker Desktop was copied to /Applications/Docker.app. Complete Docker Desktop's first-run setup window, then click Refresh.",
		};
	} finally {
		if (attached) {
			await runSetupCommand(["hdiutil", "detach", mountDir, "-quiet"], 20_000);
		}
		rmSync(tempDir, { recursive: true, force: true });
	}
}

async function installOnWindows(): Promise<DockerActionOutcome> {
	const winget = resolveCommand("winget", "win32");
	if (winget) {
		const res = await runSetupCommand(
			[
				winget,
				"install",
				"-e",
				"--id",
				"Docker.DockerDesktop",
				"--accept-package-agreements",
				"--accept-source-agreements",
			],
			600_000,
		);
		const exe = windowsDockerDesktopExe();
		if (exe) {
			try {
				Bun.spawn([exe], { stdout: "ignore", stderr: "ignore", detached: true });
			} catch {
				// User can launch manually if Windows Defender / UAC blocked.
			}
		}
		const ready = await waitForDockerReady(45_000);
		return {
			ok: ready || res.ok,
			output: res.output,
		};
	}

	const url = windowsDockerDownloadUrl();
	const tempDir = mkdtempSync(join(tmpdir(), "thinkrail-docker-win-"));
	const exePath = join(tempDir, "DockerDesktopInstaller.exe");
	try {
		const psDownload = await runSetupCommand(
			[
				"powershell.exe",
				"-NoProfile",
				"-Command",
				`Invoke-WebRequest -Uri '${url}' -OutFile '${exePath}'`,
			],
			480_000,
		);
		if (!psDownload.ok) {
			return {
				ok: false,
				output: psDownload.output || "Failed to download Docker Desktop installer.",
			};
		}
		const install = await runSetupCommand(
			[exePath, "install", "--quiet", "--accept-license"],
			600_000,
		);
		if (!install.ok) {
			return {
				ok: false,
				output: install.output || "Docker Desktop installer did not complete cleanly.",
			};
		}
		const ready = await waitForDockerReady(45_000);
		return { ok: ready || install.ok, output: install.output };
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
}

async function installOnLinux(): Promise<DockerActionOutcome> {
	const isRoot = process.getuid?.() === 0;
	const pkexec = resolveCommand("pkexec", "linux");
	if (!isRoot && !pkexec) {
		return {
			ok: false,
			output:
				"Administrator privileges (pkexec) are unavailable in this environment. Run `curl -fsSL https://get.docker.com | sudo sh && sudo systemctl enable --now docker` in your terminal.",
		};
	}
	const user = process.env.USER || "";
	const groupCmd = user ? ` && usermod -aG docker '${user.replace(/'/g, "")}' || true` : "";
	const script = `curl -fsSL https://get.docker.com | sh && systemctl enable --now docker${groupCmd}`;
	const cmd = pkexec && !isRoot ? [pkexec, "sh", "-c", script] : ["sh", "-c", script];
	const res = await runSetupCommand(cmd, 600_000);
	if (!res.ok) {
		return {
			ok: false,
			output: res.output || "Docker Engine installation failed.",
		};
	}
	const ready = await waitForDockerReady(20_000);
	return { ok: ready || res.ok, output: res.output };
}

export function installDockerEngine(): Promise<DockerActionOutcome> {
	return withSetupLock(async () => {
		const platform = currentPlatform();
		if (platform === "darwin") return installOnMacOs();
		if (platform === "win32") return installOnWindows();
		return installOnLinux();
	});
}
