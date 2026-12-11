import { dataDir } from "../persistence";
import { DockerSandboxEngine } from "./engine";
import { SidecarGitBroker } from "./gitBroker";
import { SandboxManager } from "./manager";
import { defaultSandboxStore } from "./store";

let manager: SandboxManager | null = null;

/** The host's single sandbox manager; tests can replace it with a fake engine. */
export function sandboxManager(): SandboxManager {
	if (!manager) {
		manager = new SandboxManager({
			engine: new DockerSandboxEngine(),
			store: defaultSandboxStore(),
			gitBroker: new SidecarGitBroker(dataDir()),
		});
	}
	return manager;
}

export function setSandboxManagerForTests(next: SandboxManager | null): void {
	manager = next;
}

export function resetSandboxManager(): void {
	manager = null;
}
