import {
	chmodSync,
	createWriteStream,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { dataDir } from "../persistence";
import { TTS_CATALOG, type TtsModelSpec } from "./catalog";

export type TtsDownloadState = "idle" | "downloading" | "error";
export type TtsDownloadPhase = "listing" | "downloading" | "installing" | "done" | "error";

interface ModelDownloadRuntime {
	state: TtsDownloadState;
	phase?: TtsDownloadPhase;
	progress: number;
	currentFile?: string;
	downloadedBytes: number;
	totalBytes: number;
	completedFiles: number;
	totalFiles: number;
	error?: string;
	needsHfToken?: boolean;
	controller?: AbortController;
}

const runtimeByModel = new Map<string, ModelDownloadRuntime>();
const COMPLETE_MARKER = ".thinkrail-complete";

function ttsRootDir(): string {
	return join(dataDir(), "tts");
}

function hfTokenPath(): string {
	return join(ttsRootDir(), "hf-token.json");
}

export function getTtsModelDir(id: string): string {
	return join(ttsRootDir(), id);
}

export function isTtsModelInstalled(id: string): boolean {
	const entry = runtimeByModel.get(id);
	if (entry?.state === "downloading") return false;
	return existsSync(join(getTtsModelDir(id), COMPLETE_MARKER));
}

export function readHfToken(): string | null {
	try {
		const path = hfTokenPath();
		if (existsSync(path)) {
			const parsed = JSON.parse(readFileSync(path, "utf8")) as { token?: unknown };
			if (typeof parsed.token === "string" && parsed.token.trim().length > 0) {
				return parsed.token.trim();
			}
		}
	} catch {
		// Fall through to env vars if the file is unreadable.
	}
	const envToken = process.env.HF_TOKEN ?? process.env.HUGGING_FACE_HUB_TOKEN;
	return envToken && envToken.trim().length > 0 ? envToken.trim() : null;
}

export function hasHfTokenConfigured(): boolean {
	return readHfToken() !== null;
}

export function saveHfToken(rawToken: string): boolean {
	const token = rawToken.trim();
	const path = hfTokenPath();
	mkdirSync(dirname(path), { recursive: true });
	if (!token) {
		try {
			writeFileSync(path, JSON.stringify({ token: "" }), { mode: 0o600 });
			chmodSync(path, 0o600);
		} catch {
			// ignore
		}
		return hasHfTokenConfigured();
	}
	writeFileSync(path, JSON.stringify({ token }), { mode: 0o600 });
	chmodSync(path, 0o600);
	for (const [id, entry] of runtimeByModel) {
		if (entry.needsHfToken && entry.state === "error") {
			runtimeByModel.set(id, {
				state: "idle",
				progress: 0,
				downloadedBytes: 0,
				totalBytes: 0,
				completedFiles: 0,
				totalFiles: 0,
			});
		}
	}
	return true;
}

export function getTtsModelRuntime(id: string): {
	downloadState: TtsDownloadState;
	downloadPhase?: TtsDownloadPhase;
	downloadProgress?: number;
	downloadFile?: string;
	downloadedBytes?: number;
	totalBytes?: number;
	completedFiles?: number;
	totalFiles?: number;
	downloadError?: string;
	needsHfToken?: boolean;
} {
	const entry = runtimeByModel.get(id);
	if (!entry) return { downloadState: "idle" };
	return {
		downloadState: entry.state,
		...(entry.phase ? { downloadPhase: entry.phase } : {}),
		...(entry.state === "downloading" ? { downloadProgress: entry.progress } : {}),
		...(entry.currentFile ? { downloadFile: entry.currentFile } : {}),
		...(entry.downloadedBytes > 0 ? { downloadedBytes: entry.downloadedBytes } : {}),
		...(entry.totalBytes > 0 ? { totalBytes: entry.totalBytes } : {}),
		...(entry.completedFiles > 0 ? { completedFiles: entry.completedFiles } : {}),
		...(entry.totalFiles > 0 ? { totalFiles: entry.totalFiles } : {}),
		...(entry.error ? { downloadError: entry.error } : {}),
		...(entry.needsHfToken ? { needsHfToken: true } : {}),
	};
}

export function findTtsModelSpec(id: string): TtsModelSpec | undefined {
	return TTS_CATALOG.find((m) => m.id === id);
}

interface HfRepoFile {
	path: string;
	size: number;
}

function hfHeaders(token: string | null): Record<string, string> {
	return token ? { authorization: `Bearer ${token}` } : {};
}

async function listHfRepoFiles(
	repo: string,
	token: string | null,
	signal: AbortSignal,
): Promise<{ files: HfRepoFile[]; needsHfToken?: boolean; error?: string }> {
	const treeUrl = `https://huggingface.co/api/models/${repo}/tree/main?recursive=true`;
	const res = await fetch(treeUrl, { headers: hfHeaders(token), signal });
	if (res.status === 401 || res.status === 403) {
		return {
			files: [],
			needsHfToken: true,
			error: "Hugging Face rejected access (401/403). Add a valid HF key with access to this repo.",
		};
	}
	if (!res.ok) {
		return {
			files: [],
			error: `Hugging Face API error (${res.status}) while listing ${repo}.`,
		};
	}
	const payload = (await res.json()) as Array<{
		type?: string;
		path?: string;
		size?: number;
		lfs?: { size?: number };
	}>;
	const files: HfRepoFile[] = [];
	for (const item of payload) {
		if (item.type !== "file" || !item.path) continue;
		const size = typeof item.lfs?.size === "number" ? item.lfs.size : (item.size ?? 0);
		files.push({ path: item.path, size });
	}
	return { files };
}

function safeTargetPath(root: string, relPath: string): string {
	const absRoot = resolve(root);
	const target = resolve(absRoot, relPath);
	if (!target.startsWith(`${absRoot}/`)) {
		throw new Error(`Unsafe file path in HF repo: ${relPath}`);
	}
	return target;
}

async function streamResponseToFile(
	res: Response,
	dest: string,
	signal: AbortSignal,
	onChunk: (bytes: number) => void,
): Promise<void> {
	const body = res.body;
	if (!body) {
		const buf = new Uint8Array(await res.arrayBuffer());
		await writeFile(dest, buf);
		onChunk(buf.byteLength);
		return;
	}
	const reader = body.getReader();
	const stream = createWriteStream(dest);
	const onAbort = () => {
		stream.destroy();
	};
	signal.addEventListener("abort", onAbort, { once: true });
	try {
		while (true) {
			if (signal.aborted) {
				await reader.cancel();
				break;
			}
			const { done, value } = await reader.read();
			if (done) break;
			if (value && value.byteLength > 0) {
				if (!stream.write(value)) {
					await new Promise<void>((resWrite) => stream.once("drain", () => resWrite()));
				}
				onChunk(value.byteLength);
			}
		}
		if (!signal.aborted) {
			await new Promise<void>((resEnd, rejEnd) => {
				stream.end((err?: Error | null) => {
					if (err) rejEnd(err);
					else resEnd();
				});
			});
		}
	} finally {
		signal.removeEventListener("abort", onAbort);
		if (signal.aborted) {
			stream.destroy();
		}
	}
}

export async function startTtsModelDownload(id: string): Promise<{
	ok: boolean;
	needsHfToken?: boolean;
	error?: string;
}> {
	const spec = findTtsModelSpec(id);
	if (!spec) return { ok: false, error: "Unknown TTS model." };

	const existing = runtimeByModel.get(id);
	if (existing?.state === "downloading") {
		return { ok: true };
	}

	const token = readHfToken();
	if (spec.requiresHfToken && !token) {
		runtimeByModel.set(id, {
			state: "error",
			phase: "error",
			progress: 0,
			downloadedBytes: 0,
			totalBytes: 0,
			completedFiles: 0,
			totalFiles: 0,
			needsHfToken: true,
			error: "This model requires a Hugging Face key.",
		});
		return { ok: false, needsHfToken: true, error: "This model requires a Hugging Face key." };
	}

	const controller = new AbortController();
	runtimeByModel.set(id, {
		state: "downloading",
		phase: "listing",
		progress: 0,
		downloadedBytes: 0,
		totalBytes: 0,
		completedFiles: 0,
		totalFiles: 0,
		controller,
	});

	const listed = await listHfRepoFiles(spec.hfRepo, token, controller.signal).catch((err) => ({
		files: [] as HfRepoFile[],
		needsHfToken: false,
		error: err instanceof Error ? err.message : "Failed to reach Hugging Face.",
	}));

	if (listed.needsHfToken || listed.error || listed.files.length === 0) {
		const error = listed.error ?? "No downloadable files found in Hugging Face repository.";
		runtimeByModel.set(id, {
			state: "error",
			phase: "error",
			progress: 0,
			downloadedBytes: 0,
			totalBytes: 0,
			completedFiles: 0,
			totalFiles: 0,
			...(listed.needsHfToken ? { needsHfToken: true } : {}),
			error,
		});
		return { ok: false, ...(listed.needsHfToken ? { needsHfToken: true } : {}), error };
	}

	const totalBytes = listed.files.reduce((sum, f) => sum + Math.max(f.size, 0), 0);
	const totalFiles = listed.files.length;
	runtimeByModel.set(id, {
		state: "downloading",
		phase: "downloading",
		progress: 0,
		downloadedBytes: 0,
		totalBytes,
		completedFiles: 0,
		totalFiles,
		controller,
	});

	void (async () => {
		const targetDir = getTtsModelDir(id);
		try {
			await rm(join(targetDir, COMPLETE_MARKER), { force: true });
			await mkdir(targetDir, { recursive: true });
			let downloadedBytes = 0;
			let completedFiles = 0;

			for (const file of listed.files) {
				if (controller.signal.aborted) return;
				const dest = safeTargetPath(targetDir, file.path);
				await mkdir(dirname(dest), { recursive: true });
				runtimeByModel.set(id, {
					state: "downloading",
					phase: "downloading",
					progress: totalBytes > 0 ? Math.min(0.99, downloadedBytes / totalBytes) : 0,
					currentFile: file.path,
					downloadedBytes,
					totalBytes,
					completedFiles,
					totalFiles,
					controller,
				});

				const fileUrl = `https://huggingface.co/${spec.hfRepo}/resolve/main/${file.path
					.split("/")
					.map(encodeURIComponent)
					.join("/")}`;
				const res = await fetch(fileUrl, {
					headers: hfHeaders(token),
					signal: controller.signal,
				});
				if (res.status === 401 || res.status === 403) {
					runtimeByModel.set(id, {
						state: "error",
						phase: "error",
						progress: 0,
						downloadedBytes,
						totalBytes,
						completedFiles,
						totalFiles,
						needsHfToken: true,
						error:
							"Hugging Face rejected access (401/403). Add a valid HF key with access to this repo.",
					});
					return;
				}
				if (!res.ok) {
					throw new Error(`Failed downloading ${file.path} (${res.status}).`);
				}
				let lastFlush = 0;
				await streamResponseToFile(res, dest, controller.signal, (chunkBytes) => {
					downloadedBytes += chunkBytes;
					const now = Date.now();
					if (now - lastFlush >= 150) {
						lastFlush = now;
						runtimeByModel.set(id, {
							state: "downloading",
							phase: "downloading",
							progress: totalBytes > 0 ? Math.min(0.98, downloadedBytes / totalBytes) : 0,
							currentFile: file.path,
							downloadedBytes,
							totalBytes,
							completedFiles,
							totalFiles,
							controller,
						});
					}
				});
				completedFiles += 1;
			}

			if (controller.signal.aborted) return;
			runtimeByModel.set(id, {
				state: "downloading",
				phase: "installing",
				progress: 0.99,
				downloadedBytes,
				totalBytes,
				completedFiles,
				totalFiles,
				controller,
			});

			await writeFile(
				join(targetDir, COMPLETE_MARKER),
				JSON.stringify({ id, hfRepo: spec.hfRepo, completedAt: new Date().toISOString() }),
			);
			runtimeByModel.set(id, {
				state: "idle",
				phase: "done",
				progress: 1,
				downloadedBytes,
				totalBytes: Math.max(totalBytes, downloadedBytes),
				completedFiles,
				totalFiles,
			});
		} catch (err) {
			if (controller.signal.aborted) {
				runtimeByModel.set(id, {
					state: "idle",
					progress: 0,
					downloadedBytes: 0,
					totalBytes: 0,
					completedFiles: 0,
					totalFiles: 0,
				});
				return;
			}
			runtimeByModel.set(id, {
				state: "error",
				phase: "error",
				progress: 0,
				downloadedBytes: 0,
				totalBytes: 0,
				completedFiles: 0,
				totalFiles: 0,
				error: err instanceof Error ? err.message : "Download failed.",
			});
		}
	})();

	return { ok: true };
}

export function cancelTtsModelDownload(id: string): void {
	const entry = runtimeByModel.get(id);
	if (entry?.controller) {
		entry.controller.abort();
	}
	runtimeByModel.set(id, {
		state: "idle",
		progress: 0,
		downloadedBytes: 0,
		totalBytes: 0,
		completedFiles: 0,
		totalFiles: 0,
	});
}

export async function removeTtsModel(id: string): Promise<void> {
	if (!/^[a-z0-9._-]+$/i.test(id)) throw new Error("invalid model id");
	cancelTtsModelDownload(id);
	await rm(getTtsModelDir(id), { recursive: true, force: true });
	runtimeByModel.delete(id);
}
