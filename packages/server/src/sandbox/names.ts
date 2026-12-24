import type { SandboxEnvironment } from "@thinkrail/contracts";

/** DNS label limit: resource names double as hostnames on the environment network. */
export const SANDBOX_NAME_MAX_LENGTH = 63;

const SLUG_MAX_LENGTH = 24;

/** Project-name slug appended to every resource so Docker Desktop shows which project it belongs to. */
export function sandboxProjectSlug(name: string): string {
	const ascii = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
	const slug = ascii
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, SLUG_MAX_LENGTH)
		.replace(/^-+|-+$/g, "");
	return slug || "project";
}

/** Short environment id used in resource names; the full id lives in the `thinkrail.environment` label. */
export function sandboxShortId(environmentId: string): string {
	return environmentId.slice(0, 8);
}

export interface SandboxResourceNames {
	container: string;
	proxy: string;
	ingress: string;
	git: string;
	network: string;
	homeVolume: string;
}

/** Deterministic, DNS-safe names for one environment, all ending in `-<project-slug>`. */
export function sandboxResourceNames(
	environment: Pick<SandboxEnvironment, "id" | "name">,
): SandboxResourceNames {
	const suffix = `${sandboxShortId(environment.id)}-${sandboxProjectSlug(environment.name)}`;
	return {
		container: `tr-sandbox-${suffix}`,
		proxy: `tr-sandbox-proxy-${suffix}`,
		ingress: `tr-sandbox-ingress-${suffix}`,
		git: `tr-sandbox-git-${suffix}`,
		network: `tr-sandbox-net-${suffix}`,
		homeVolume: `tr-sandbox-home-${suffix}`,
	};
}

/** Legacy UUID-only names from before the project suffix; removed so upgrades leave no garbage. */
export function legacySandboxResourceNames(environmentId: string): SandboxResourceNames {
	return {
		container: `tr-sandbox-${environmentId}`,
		proxy: `tr-sandbox-proxy-${environmentId}`,
		ingress: `tr-sandbox-ingress-${environmentId}`,
		git: `tr-sandbox-git-${environmentId}`,
		network: `tr-sandbox-net-${environmentId}`,
		homeVolume: `tr-sandbox-home-${environmentId}`,
	};
}

/** Canonical internal DNS suffix for unidirectional sandbox-to-sandbox service links. */
export const SANDBOX_LINK_DOMAIN = "sandbox.internal";

export function sandboxServiceLinkBridgeName(linkId: string): string {
	return `tr-sandbox-link-${sandboxShortId(linkId)}`;
}

export function sandboxServiceLinkHost(alias: string): string {
	return `${alias}.${SANDBOX_LINK_DOMAIN}`;
}
