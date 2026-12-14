import { describe, expect, test } from "bun:test";
import { delimiter } from "node:path";
import {
	augmentedDockerPath,
	buildDockerEngineStatus,
	currentPlatform,
	inspectDockerMetadata,
	resolveLiveDockerSocketHost,
} from "./dockerSetup";

describe("dockerSetup", () => {
	test("maps OS platforms cleanly", () => {
		expect(currentPlatform("darwin")).toBe("darwin");
		expect(currentPlatform("win32")).toBe("win32");
		expect(currentPlatform("linux")).toBe("linux");
		expect(currentPlatform("freebsd")).toBe("linux");
	});

	test("augments PATH without duplicating existing directories", () => {
		const path = augmentedDockerPath(
			`/usr/bin${delimiter}/opt/homebrew/bin`,
			"darwin",
			"/Users/test",
		);
		const entries = path.split(delimiter);
		expect(entries[0]).toBe("/usr/bin");
		expect(entries.filter((entry) => entry === "/opt/homebrew/bin")).toHaveLength(1);
		expect(entries).toContain("/Applications/Docker.app/Contents/Resources/bin");
	});

	test("reports missing vs daemon-stopped vs ready metadata per OS", () => {
		const macMissing = inspectDockerMetadata(false, null, "darwin");
		expect(macMissing.platform).toBe("darwin");
		expect(macMissing.state).toBe("missing");
		expect(macMissing.canInstall).toBe(true);
		expect(macMissing.canStartDaemon).toBe(false);
		expect(macMissing.downloadUrl).toContain("desktop.docker.com/mac/main/");

		const winMissing = inspectDockerMetadata(false, null, "win32");
		expect(winMissing.platform).toBe("win32");
		expect(winMissing.state).toBe("missing");
		expect(winMissing.canInstall).toBe(true);
		expect(winMissing.downloadUrl).toContain("desktop.docker.com/win/main/");

		const linuxMissing = inspectDockerMetadata(false, null, "linux");
		expect(linuxMissing.platform).toBe("linux");
		expect(linuxMissing.state).toBe("missing");
		expect(linuxMissing.installCommand).toContain("get.docker.com");
		expect(linuxMissing.downloadUrl).toContain("docs.docker.com/engine/install/");

		const ready = buildDockerEngineStatus(
			{ kind: "docker", available: true, version: "27.5.1" },
			"/usr/local/bin/docker",
			"linux",
		);
		expect(ready.state).toBe("ready");
		expect(ready.binaryPath).toBe("/usr/local/bin/docker");
		expect(ready.version).toBe("27.5.1");

		const stopped = buildDockerEngineStatus(
			{ kind: "docker", available: false, detail: "Cannot connect" },
			"/usr/local/bin/docker",
			"darwin",
		);
		expect(stopped.state).toBe("daemon-stopped");
		expect(stopped.canInstall).toBe(true);
	});

	test("resolves alternate macOS Docker sockets (Colima / OrbStack) when desktop socket is absent", () => {
		expect(
			resolveLiveDockerSocketHost(
				"darwin",
				"/Users/client",
				(p) => p === "/Users/client/.colima/default/docker.sock",
			),
		).toBe("unix:///Users/client/.colima/default/docker.sock");

		expect(
			resolveLiveDockerSocketHost(
				"darwin",
				"/Users/client",
				(p) => p === "/Users/client/.orbstack/run/docker.sock",
			),
		).toBe("unix:///Users/client/.orbstack/run/docker.sock");

		expect(resolveLiveDockerSocketHost("darwin", "/Users/client", () => false)).toBeUndefined();
	});
});
