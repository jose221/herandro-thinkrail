const PROTOCOL_BLOCK_PATTERNS: readonly RegExp[] = [
	/<\|?tool_call\|?>[\s\S]*?<\|?\/tool_call\|?>/gi,
	/<\|?tool_result\|?>[\s\S]*?<\|?\/tool_result\|?>/gi,
];

const PROTOCOL_MARKER_PATTERNS: readonly RegExp[] = [
	/<\|?lim_start\|?>\s*[A-Za-z_]*/gi,
	/<\|?lim_end\|?>/gi,
	/<\|?lim_sep\|?>/gi,
	/<\|?im_start\|?>\s*[A-Za-z_]*/gi,
	/<\|?im_end\|?>/gi,
	/<\|?endoftext\|?>/gi,
	/<\|?\/tool_call\|?>/gi,
	/<\|?\/tool_result\|?>/gi,
	/<\|?start_header_id\|?>/gi,
	/<\|?end_header_id\|?>/gi,
	/<\|?eot_id\|?>/gi,
];

/** Markers that only appear when a provider leaked the model's own chat template. */
const LEAK_SIGNATURE = /<\|?(?:lim_start|lim_sep|tool_call|im_start|start_header_id)\|?>/i;

export interface SanitizedAssistantText {
	/** Text safe to render; protocol scaffolding and raw tool-call payloads removed. */
	text: string;
	/** The provider leaked its chat template, so the raw text is worth keeping behind a toggle. */
	leaked: boolean;
}

export function sanitizeAssistantProtocol(raw: string): SanitizedAssistantText {
	if (!LEAK_SIGNATURE.test(raw)) return { text: raw, leaked: false };
	let text = raw;
	for (const pattern of PROTOCOL_BLOCK_PATTERNS) text = text.replace(pattern, "");
	for (const pattern of PROTOCOL_MARKER_PATTERNS) text = text.replace(pattern, "");
	if (text === raw) return { text: raw, leaked: false };
	return {
		text: text
			.replace(/[ \t]+\n/g, "\n")
			.replace(/\n{3,}/g, "\n\n")
			.trim(),
		leaked: true,
	};
}
