import { dataDir } from "../persistence";
import { DockerSandboxEngine } from "./engine";
import { SidecarGitBroker } from "./gitBroker";
import { SandboxManager } from "./manager";
import { defaultSandboxStore } from "./store";

let manager: SandboxManager | null = null;
let idleTimer: ReturnType<typeof setInterval> | null = null;

/** The host's single sandbox manager; tests can replace it with a fake engine. */
export function sandboxManager(): SandboxManager {
	if (!manager) {
		manager = new SandboxManager({
			engine: new DockerSandboxEngine(),
			store: defaultSandboxStore(),
			gitBroker: new SidecarGitBroker(dataDir()),
		});
		void manager.pruneOrphans().catch(() => undefined);
		idleTimer = setInterval(() => {
			void manager?.reap().catch(() => undefined);
			void manager?.pruneOrphans().catch(() => undefined);
		}, 60_000);
		idleTimer.unref?.();
	}
	return manager;
}

export function setSandboxManagerForTests(next: SandboxManager | null): void {
	if (idleTimer) clearInterval(idleTimer);
	idleTimer = null;
	manager = next;
}

export function resetSandboxManager(): void {
	if (idleTimer) clearInterval(idleTimer);
	idleTimer = null;
	manager = null;
}
