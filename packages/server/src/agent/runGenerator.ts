import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
	type AgentSession,
	createAgentSession,
	getAgentDir,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { RunAttachment } from "@thinkrail/contracts";
import { buildResourceLoader } from "./extensions";
import { piDefaultModelRef, preferredDefaultModel } from "./modelDefaults";
import { createPiSettings } from "./packages";
import { getPiRuntimeGeneration, settledAvailableModels } from "./piRuntime";
import { admissionContextFor } from "./skillAdmission";
import { createWebUiContext } from "./webUiContext";
import { resolveWireModelRef } from "./wireModel";

const RUN_GEN_TIMEOUT_MS = 240_000;
const MAX_INLINE_TEXT_BYTES = 24_000;

export interface RunDraftAgentRequest {
	workspaceId: string;
	cwd: string;
	prompt: string;
	model?: string | undefined;
	thinking?: string | undefined;
	attachments?: RunAttachment[] | undefined;
	onStep?: ((step: string) => void) | undefined;
	signal?: AbortSignal | undefined;
}

function isTextAttachment(att: RunAttachment): boolean {
	if (att.mimeType.startsWith("text/")) return true;
	return (
		/(json|xml|yaml|yml|javascript|typescript|shellscript|x-sh|x-python|toml|csv|markdown)/i.test(
			att.mimeType,
		) ||
		/\.(sh|bash|zsh|env|json|ya?ml|toml|md|txt|ts|tsx|js|jsx|py|go|rs|sql|ini|conf|log)$/i.test(
			att.name,
		)
	);
}

export function prepareRunAttachments(attachments: RunAttachment[] | undefined): {
	images: Array<{ type: "image"; mimeType: string; data: string }>;
	promptAppendix: string;
	cleanup: () => void;
} {
	if (!attachments || attachments.length === 0) {
		return { images: [], promptAppendix: "", cleanup: () => {} };
	}
	const images: Array<{ type: "image"; mimeType: string; data: string }> = [];
	const notes: string[] = [];
	let tempDir: string | null = null;
	const ensureDir = () => {
		if (!tempDir) tempDir = mkdtempSync(join(tmpdir(), "tr-run-attach-"));
		return tempDir;
	};
	for (const att of attachments) {
		if (att.mimeType.startsWith("image/")) {
			images.push({ type: "image", mimeType: att.mimeType, data: att.data });
			notes.push(`- Attached image: ${att.name} (${att.mimeType})`);
			continue;
		}
		const dir = ensureDir();
		const safeName = basename(att.name).replace(/[^\w.-]/g, "_") || "attachment";
		const filePath = join(dir, `${att.id.slice(0, 8)}-${safeName}`);
		const buf = Buffer.from(att.data, "base64");
		writeFileSync(filePath, buf);
		if (isTextAttachment(att) && buf.byteLength <= MAX_INLINE_TEXT_BYTES) {
			notes.push(
				`- Attached file: ${att.name} (saved at ${filePath})\n\`\`\`\n${buf.toString("utf8")}\n\`\`\``,
			);
		} else {
			notes.push(
				`- Attached file: ${att.name} (${att.mimeType}, ${buf.byteLength} bytes, saved at ${filePath})`,
			);
		}
	}
	return {
		images,
		promptAppendix: notes.length > 0 ? `\n\nAttached context:\n${notes.join("\n")}` : "",
		cleanup: () => {
			if (tempDir) {
				try {
					rmSync(tempDir, { recursive: true, force: true });
				} catch {}
			}
		},
	};
}

function finalAssistantText(session: AgentSession): string | null {
	const messages = session.messages;
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index];
		if (message?.role !== "assistant") continue;
		const content = message.content;
		const text = Array.isArray(content)
			? content
					.flatMap((part) =>
						part &&
						typeof part === "object" &&
						part.type === "text" &&
						typeof part.text === "string"
							? [part.text]
							: [],
					)
					.join("\n")
					.trim()
			: "";
		if (text) return text;
	}
	return null;
}

function lastAssistantError(session: AgentSession): string | null {
	const messages = session.messages;
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index];
		if (message?.role !== "assistant") continue;
		const errorMessage = (message as { errorMessage?: unknown }).errorMessage;
		if (typeof errorMessage === "string" && errorMessage.trim()) return errorMessage.trim();
	}
	return null;
}

export async function runDraftGenerationWithAgent(request: RunDraftAgentRequest): Promise<string> {
	const generation = await getPiRuntimeGeneration();
	const available = settledAvailableModels(generation.runtime);
	const explicit = request.model
		? resolveWireModelRef(generation.runtime, available, request.model)
		: null;
	if (request.model && !explicit) {
		throw new Error(`Model "${request.model}" is not currently available.`);
	}
	const preferredRef = piDefaultModelRef();
	const preferred = preferredRef
		? available.find(
				(model) => model.provider === preferredRef.provider && model.id === preferredRef.id,
			)
		: undefined;
	const model = explicit ?? preferred ?? preferredDefaultModel(available) ?? null;
	if (!model) {
		throw new Error(
			"No AI provider model is configured. Select an available provider model or ACP client.",
		);
	}

	const agentDir = getAgentDir();
	const settingsManager = createPiSettings(request.cwd, agentDir, {
		projectTrusted: true,
		packages: "enabled",
	});
	const resourceLoader = await buildResourceLoader(
		request.cwd,
		settingsManager,
		() => admissionContextFor(undefined),
		generation.excludedSessionExtensionPaths,
	);
	const thinkingLevel =
		request.thinking && request.thinking !== "off"
			? (request.thinking as "minimal" | "low" | "medium" | "high" | "xhigh" | "max")
			: undefined;

	const { images, promptAppendix, cleanup } = prepareRunAttachments(request.attachments);
	let session: AgentSession | undefined;
	const abort = () => {
		void session?.abort().catch(() => {});
	};
	const timeout = setTimeout(abort, RUN_GEN_TIMEOUT_MS);
	request.signal?.addEventListener("abort", abort, { once: true });

	try {
		request.onStep?.(`Starting ${model.provider}/${model.id}...`);
		const created = await createAgentSession({
			cwd: request.cwd,
			modelRuntime: generation.runtime,
			model,
			...(thinkingLevel ? { thinkingLevel } : {}),
			resourceLoader,
			sessionManager: SessionManager.inMemory(request.cwd),
			settingsManager,
		});
		session = created.session;
		const unsubscribe = session.subscribe((event) => {
			if (event.type === "tool_execution_start") {
				request.onStep?.(`tool: ${event.toolName}`);
			} else if (event.type === "agent_start") {
				request.onStep?.("Thinking...");
			}
		});
		try {
			await session.bindExtensions({
				mode: "rpc",
				uiContext: createWebUiContext(`runs-generate:${request.workspaceId}`),
				onError: () => {},
			});
			await session.prompt(`${request.prompt}${promptAppendix}`, {
				expandPromptTemplates: false,
				...(images.length > 0 ? { images } : {}),
			});
			const text = finalAssistantText(session);
			if (text) return text;
			const assistantError = lastAssistantError(session);
			if (assistantError) {
				throw new Error(assistantError);
			}
			throw new Error(`Model ${model.provider}/${model.id} returned an empty response.`);
		} finally {
			unsubscribe();
		}
	} finally {
		clearTimeout(timeout);
		request.signal?.removeEventListener("abort", abort);
		cleanup();
		try {
			await session?.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
		} catch {}
		session?.dispose();
	}
}
