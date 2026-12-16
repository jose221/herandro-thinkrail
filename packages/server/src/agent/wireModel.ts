import type { Api, Model } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

type RuntimeModel = ReturnType<ModelRuntime["getAvailableSnapshot"]>[number];

/**
 * Resolve `"provider/id"` or a unique bare model id against the settled available models.
 */
export function resolveWireModelRef(
	_runtime: ModelRuntime,
	available: readonly RuntimeModel[],
	ref: string,
): Model<Api> | null {
	const trimmed = ref.trim();
	if (!trimmed) return null;
	const slash = trimmed.indexOf("/");
	if (slash > 0) {
		const provider = trimmed.slice(0, slash);
		const id = trimmed.slice(slash + 1);
		return available.find((model) => model.provider === provider && model.id === id) ?? null;
	}
	const matches = available.filter((model) => model.id === trimmed);
	return matches.length === 1 ? (matches[0] ?? null) : null;
}
