import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	DEFAULT_SANDBOX_SETTINGS,
	type ProjectSandboxPolicy,
	SANDBOX_MAX_ENVIRONMENTS,
	type SandboxEnvironment,
	type SandboxServiceLink,
	type SandboxSettings,
	type WorkspaceSandboxOverride,
} from "@thinkrail/contracts";
import { dataDir } from "../persistence";

export interface SandboxStoreFile {
	version: 1;
	settings: SandboxSettings;
	environments: SandboxEnvironment[];
	projects: Record<string, ProjectSandboxPolicy>;
	workspaces: Record<string, WorkspaceSandboxOverride>;
	links?: SandboxServiceLink[];
}

function emptyValue(): SandboxStoreFile {
	return {
		version: 1,
		settings: {
			...DEFAULT_SANDBOX_SETTINGS,
			defaultResources: { ...DEFAULT_SANDBOX_SETTINGS.defaultResources },
			network: { ...DEFAULT_SANDBOX_SETTINGS.network },
		},
		environments: [],
		projects: {},
		workspaces: {},
		links: [],
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeSettings(value: unknown): SandboxSettings {
	const raw = isRecord(value) ? value : {};
	const rawMax = raw.maxEnvironments;
	const maxEnvironments =
		typeof rawMax === "number" &&
		Number.isInteger(rawMax) &&
		rawMax >= SANDBOX_MAX_ENVIRONMENTS.min &&
		rawMax <= SANDBOX_MAX_ENVIRONMENTS.max
			? rawMax
			: DEFAULT_SANDBOX_SETTINGS.maxEnvironments;
	return {
		...DEFAULT_SANDBOX_SETTINGS,
		...raw,
		maxEnvironments,
		defaultResources: {
			...DEFAULT_SANDBOX_SETTINGS.defaultResources,
			...(isRecord(raw.defaultResources) ? raw.defaultResources : {}),
		},
		network: {
			...DEFAULT_SANDBOX_SETTINGS.network,
			...(isRecord(raw.network) ? raw.network : {}),
		},
	} as SandboxSettings;
}

function normalize(value: unknown): SandboxStoreFile {
	if (!isRecord(value)) return emptyValue();
	return {
		version: 1,
		settings: mergeSettings(value.settings),
		environments: Array.isArray(value.environments)
			? value.environments.filter(
					(entry): entry is SandboxEnvironment =>
						isRecord(entry) && typeof entry.id === "string" && typeof entry.name === "string",
				)
			: [],
		projects: isRecord(value.projects)
			? (value.projects as Record<string, ProjectSandboxPolicy>)
			: {},
		workspaces: isRecord(value.workspaces)
			? (value.workspaces as Record<string, WorkspaceSandboxOverride>)
			: {},
		links: Array.isArray(value.links)
			? value.links.filter(
					(entry): entry is SandboxServiceLink =>
						isRecord(entry) &&
						typeof entry.id === "string" &&
						typeof entry.sourceEnvironmentId === "string" &&
						typeof entry.targetEnvironmentId === "string" &&
						typeof entry.targetPort === "number" &&
						typeof entry.alias === "string" &&
						typeof entry.listenPort === "number",
				)
			: [],
	};
}

export class SandboxStore {
	readonly file: string;
	private readonly value: SandboxStoreFile;

	constructor(file = join(dataDir(), "sandbox.json")) {
		this.file = file;
		this.value = this.load();
	}

	private load(): SandboxStoreFile {
		if (!existsSync(this.file)) return emptyValue();
		try {
			return normalize(JSON.parse(readFileSync(this.file, "utf8")));
		} catch {
			return emptyValue();
		}
	}

	get(): SandboxStoreFile {
		return this.value;
	}

	settings(): SandboxSettings {
		return this.value.settings;
	}

	environments(): SandboxEnvironment[] {
		return this.value.environments;
	}

	links(): SandboxServiceLink[] {
		return this.value.links ?? [];
	}

	upsertLink(link: SandboxServiceLink): void {
		const current = this.value.links ?? [];
		const index = current.findIndex((entry) => entry.id === link.id);
		if (index >= 0) current[index] = link;
		else current.push(link);
		this.value.links = current;
		this.save();
	}

	removeLink(id: string): void {
		this.value.links = (this.value.links ?? []).filter((entry) => entry.id !== id);
		this.save();
	}

	projectPolicy(projectId: string): ProjectSandboxPolicy | undefined {
		return this.value.projects[projectId];
	}

	workspaceOverride(workspaceId: string): WorkspaceSandboxOverride | undefined {
		return this.value.workspaces[workspaceId];
	}

	save(): void {
		mkdirSync(dirname(this.file), { recursive: true });
		const temp = `${this.file}.${process.pid}.tmp`;
		writeFileSync(temp, `${JSON.stringify(this.value, null, "\t")}\n`, { mode: 0o600 });
		renameSync(temp, this.file);
	}

	updateSettings(patch: Partial<SandboxSettings>): SandboxSettings {
		this.value.settings = {
			...this.value.settings,
			...patch,
			defaultResources: {
				...this.value.settings.defaultResources,
				...(patch.defaultResources ?? {}),
			},
			network: { ...this.value.settings.network, ...(patch.network ?? {}) },
		};
		this.save();
		return this.value.settings;
	}

	setProjectPolicy(projectId: string, policy: ProjectSandboxPolicy | null): void {
		if (policy) this.value.projects[projectId] = policy;
		else delete this.value.projects[projectId];
		this.save();
	}

	setWorkspaceOverride(workspaceId: string, override: WorkspaceSandboxOverride | null): void {
		if (override) this.value.workspaces[workspaceId] = override;
		else delete this.value.workspaces[workspaceId];
		this.save();
	}

	upsertEnvironment(environment: SandboxEnvironment): void {
		const index = this.value.environments.findIndex((entry) => entry.id === environment.id);
		if (index >= 0) this.value.environments[index] = environment;
		else this.value.environments.push(environment);
		this.save();
	}

	removeEnvironment(id: string): void {
		this.value.environments = this.value.environments.filter((entry) => entry.id !== id);
		this.save();
	}

	enabled(): boolean {
		return this.value.settings.enabled;
	}
}

export function defaultSandboxStore(): SandboxStore {
	return new SandboxStore();
}
