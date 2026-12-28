import type { AcpSessionSnapshot, AcpToolCallSummary } from "@thinkrail/contracts";
import type { AcpSessionQueueState } from "./acpStore";

const ACP_SUGGEST_NEXT_STEPS_RE = /(?:^|__|\/|\.|:)suggest_next_steps$/i;
const NONE: readonly string[] = [];

export function isAcpSuggestNextStepsTool(toolCall: AcpToolCallSummary): boolean {
	if (toolCall.toolName && ACP_SUGGEST_NEXT_STEPS_RE.test(toolCall.toolName.trim())) {
		return true;
	}
	return ACP_SUGGEST_NEXT_STEPS_RE.test(toolCall.title.trim());
}

export function deriveAcpComposerSuggestions(
	snapshot: AcpSessionSnapshot | undefined,
	queue: Pick<AcpSessionQueueState, "steering" | "followUp">,
): readonly string[] {
	if (!snapshot) return NONE;
	if (snapshot.summary.state !== "idle") return NONE;
	if (snapshot.permission !== null || snapshot.interaction !== null) return NONE;
	if (queue.steering.length > 0 || queue.followUp.length > 0) return NONE;
	const { messages, toolCalls } = snapshot;
	if (toolCalls.length === 0) return NONE;

	const messageIndex = new Map<string, number>();
	for (let i = 0; i < messages.length; i += 1) {
		const id = messages[i]?.id;
		if (id) messageIndex.set(id, i);
	}

	let lastUserIndex = -1;
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		if (messages[i]?.role === "user") {
			lastUserIndex = i;
			break;
		}
	}

	for (let i = toolCalls.length - 1; i >= 0; i -= 1) {
		const call = toolCalls[i];
		if (!call) continue;
		const anchorIdx = call.afterMessageId ? (messageIndex.get(call.afterMessageId) ?? -1) : -1;
		if (lastUserIndex >= 0 && anchorIdx < lastUserIndex) return NONE;
		if (!isAcpSuggestNextStepsTool(call)) return NONE;
		if (call.status !== "completed" || !call.suggestions?.length) return NONE;
		return call.suggestions;
	}
	return NONE;
}
