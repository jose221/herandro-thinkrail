import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { dataDir } from "../persistence";
import { findTtsModelSpec, getTtsModelDir, isTtsModelInstalled, readHfToken } from "./manager";

const RUNTIME_DIR = () => join(dataDir(), "tts", "runtime");
const VENV_DIR = () => join(RUNTIME_DIR(), ".venv");
const WORKER_SCRIPT = () => join(RUNTIME_DIR(), "worker.py");
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

const WORKER_PY = `
import base64
import io
import json
import os
import sys

models = {}

def pick_device():
    import torch
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps", torch.bfloat16
    if torch.cuda.is_available():
        return "cuda:0", torch.bfloat16
    return "cpu", torch.float32

def load_qwen(model_dir, force_cpu=False):
    cache_key = f"{model_dir}::cpu" if force_cpu else model_dir
    if cache_key in models:
        return models[cache_key]
    import torch
    from qwen_tts import Qwen3TTSModel
    if force_cpu:
        device, dtype = "cpu", torch.float32
    else:
        device, dtype = pick_device()
    model = Qwen3TTSModel.from_pretrained(model_dir, device_map=device, dtype=dtype)
    models[cache_key] = model
    return model

def load_supertonic(model_dir):
    if model_dir in models:
        return models[model_dir]
    from supertonic import TTS
    tts = TTS(model_dir=model_dir, auto_download=False)
    models[model_dir] = tts
    return tts

def _download_hf_file(repo, filename, dest_path):
    import urllib.request
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    url = f"https://huggingface.co/{repo}/resolve/main/{filename}"
    req = urllib.request.Request(url)
    hf_tok = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    if hf_tok:
        req.add_header("Authorization", f"Bearer {hf_tok}")
    with urllib.request.urlopen(req, timeout=30) as resp:
        with open(dest_path, "wb") as out_f:
            out_f.write(resp.read())

def ensure_phonon_voice(tts, voice_name, voices_root):
    if not voice_name:
        return None
    existing = {v.lower(): v for v in (tts.voices or [])}
    if voice_name.lower() in existing:
        return existing[voice_name.lower()]
    catalog_path = os.path.join(voices_root, "voices.jsonl")
    if not os.path.exists(catalog_path):
        _download_hf_file("gradium/phonon-voices", "voices.jsonl", catalog_path)
    target = None
    with open(catalog_path, "r", encoding="utf-8") as f:
        for raw_line in f:
            raw_line = raw_line.strip()
            if not raw_line:
                continue
            item = json.loads(raw_line)
            if str(item.get("name", "")).lower() == voice_name.lower():
                target = item
                break
    if not target or not target.get("filename"):
        raise RuntimeError(f"Phonon voice '{voice_name}' not found in gradium/phonon-voices.")
    rel = target["filename"]
    local_voice_path = os.path.join(voices_root, rel)
    if not os.path.exists(local_voice_path):
        _download_hf_file("gradium/phonon-voices", rel, local_voice_path)
    reg_name = target["name"]
    tts.add_voice(reg_name, local_voice_path)
    return reg_name

def load_phonon(model_dir, lang):
    cache_key = f"phonon::{model_dir}::{lang}"
    if cache_key in models:
        return models[cache_key]
    import ptts
    tts = ptts.TTS(model_dir, lang=lang)
    models[cache_key] = tts
    return tts

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req = json.loads(line)
    req_id = req.get("id")
    try:
        model_id = req.get("modelId", "")
        model_dir = req.get("modelDir", "")
        text = req.get("text", "")
        speaker = req.get("speaker", "")
        lang_code = req.get("language", "auto")

        import soundfile as sf

        if model_id.startswith("phonon-40m-"):
            import tempfile
            ph_lang = "en" if lang_code == "en" else "es"
            ph_voice = speaker or ("Zoey" if ph_lang == "en" else "Ximena")
            tts = load_phonon(model_dir, ph_lang)
            voices_root = os.path.join(os.path.dirname(model_dir), "phonon-voices")
            reg_voice = ensure_phonon_voice(tts, ph_voice, voices_root)
            tmp_path = None
            try:
                with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
                    tmp_path = tmp.name
                tts.save(tmp_path, text, voice=reg_voice)
                with open(tmp_path, "rb") as f:
                    audio_b64 = base64.b64encode(f.read()).decode("ascii")
            finally:
                if tmp_path and os.path.exists(tmp_path):
                    os.remove(tmp_path)
            out = {"id": req_id, "ok": True, "audioBase64": audio_b64, "mimeType": "audio/wav"}
            sys.stdout.write(json.dumps(out) + "\\n")
            sys.stdout.flush()
            continue

        if model_id == "supertonic-3":
            tts = load_supertonic(model_dir)
            st_lang = "es" if lang_code == "es" else "en"
            style = tts.get_voice_style(voice_name=speaker or "M1")
            wav, _duration = tts.synthesize(text=text, voice_style=style, lang=st_lang, total_steps=8, speed=1.0)
            import numpy as np
            audio = np.asarray(wav).squeeze()
            sample_rate = getattr(tts, "sample_rate", 44100)
            buf = io.BytesIO()
            sf.write(buf, audio, sample_rate, format="WAV")
            audio_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            out = {"id": req_id, "ok": True, "audioBase64": audio_b64, "mimeType": "audio/wav"}
            sys.stdout.write(json.dumps(out) + "\\n")
            sys.stdout.flush()
            continue

        if model_id.startswith("kitten-tts-2-"):
            if model_dir not in models:
                from kittenml import KittenTTS
                models[model_dir] = KittenTTS(model_dir)
            kt = models[model_dir]
            kt_voice = speaker or ("Lucia" if model_id == "kitten-tts-2-mini" and lang_code == "es" else ("Sofia" if lang_code == "es" else "Eleanor"))
            wav = kt.generate(text, voice=kt_voice)
            import numpy as np
            audio = np.asarray(wav, dtype=np.float32).squeeze()
            buf = io.BytesIO()
            sf.write(buf, audio, 24000, format="WAV")
            audio_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            out = {"id": req_id, "ok": True, "audioBase64": audio_b64, "mimeType": "audio/wav"}
            sys.stdout.write(json.dumps(out) + "\\n")
            sys.stdout.flush()
            continue

        if model_id == "zonos3-mini":
            if model_dir not in models:
                import torch
                from transformers import AutoModelForCausalLM, AutoProcessor
                device, dtype = pick_device()
                proc = AutoProcessor.from_pretrained(model_dir, trust_remote_code=True)
                mdl = AutoModelForCausalLM.from_pretrained(model_dir, torch_dtype=dtype, trust_remote_code=True).to(device)
                models[model_dir] = (proc, mdl, device)
            proc, mdl, device = models[model_dir]
            zn_voice = speaker or ("Ximena" if lang_code == "es" else "Savannah")
            inputs = proc(text=text, voice=zn_voice, return_tensors="pt").to(device)
            wav = mdl.generate(**inputs)
            import numpy as np
            audio = np.asarray(wav.detach().cpu().float()).squeeze()
            buf = io.BytesIO()
            sf.write(buf, audio, 24000, format="WAV")
            audio_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            out = {"id": req_id, "ok": True, "audioBase64": audio_b64, "mimeType": "audio/wav"}
            sys.stdout.write(json.dumps(out) + "\\n")
            sys.stdout.flush()
            continue

        if lang_code == "es":
            language = "Spanish"
        elif lang_code == "en":
            language = "English"
        else:
            language = "Auto"

        if not model_id.startswith("qwen3-tts-"):
            raise RuntimeError(f"Internal runtime for '{model_id}' is not installed yet.")

        model = load_qwen(model_dir)
        supported = []
        try:
            supported = list(model.get_supported_speakers() or [])
        except Exception:
            supported = []
        speaker_map = {str(s).lower(): s for s in supported}
        chosen_speaker = (
            speaker_map.get(str(speaker).lower(), supported[0])
            if supported
            else speaker
        )

        try:
            wavs, sample_rate = model.generate_custom_voice(
                text=text,
                language=language,
                speaker=chosen_speaker,
            )
        except RuntimeError as gen_err:
            err_text = str(gen_err).lower()
            if "probability tensor" in err_text or "nan" in err_text or "inf" in err_text:
                cpu_model = load_qwen(model_dir, force_cpu=True)
                wavs, sample_rate = cpu_model.generate_custom_voice(
                    text=text,
                    language=language,
                    speaker=chosen_speaker,
                )
            else:
                raise
        buf = io.BytesIO()
        sf.write(buf, wavs[0], sample_rate, format="WAV")
        audio_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        out = {"id": req_id, "ok": True, "audioBase64": audio_b64, "mimeType": "audio/wav"}
    except Exception as exc:
        out = {"id": req_id, "ok": False, "error": str(exc)}
    sys.stdout.write(json.dumps(out) + "\\n")
    sys.stdout.flush()
`;

interface PendingCall {
	resolve: (res: { audioBase64: string; mimeType: string }) => void;
	reject: (err: Error) => void;
}

let worker: ChildProcessWithoutNullStreams | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let nextId = 1;
const pending = new Map<number, PendingCall>();
let installPromise: Promise<string> | null = null;

function venvPythonPath(): string {
	const dir = VENV_DIR();
	return process.platform === "win32"
		? join(dir, "Scripts", "python.exe")
		: join(dir, "bin", "python");
}

function runCommand(cmd: string, args: string[], timeoutMs: number): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
		let stderr = "";
		child.stderr.on("data", (chunk: Buffer) => {
			stderr += chunk.toString("utf8").slice(-2000);
		});
		const timer = setTimeout(() => {
			child.kill("SIGTERM");
			reject(new Error(`Timed out running ${cmd} ${args.join(" ")}`));
		}, timeoutMs);
		child.on("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0) resolve();
			else reject(new Error(stderr.trim() || `${cmd} exited with code ${code ?? -1}`));
		});
	});
}

async function hasCommand(cmd: string): Promise<boolean> {
	try {
		await runCommand(cmd, ["--version"], 5_000);
		return true;
	} catch {
		return false;
	}
}

async function ensurePythonEnv(engine: "qwen" | "supertonic" | "phonon"): Promise<string> {
	const py = venvPythonPath();
	mkdirSync(RUNTIME_DIR(), { recursive: true });
	writeFileSync(WORKER_SCRIPT(), WORKER_PY, "utf8");

	const marker = join(
		RUNTIME_DIR(),
		engine === "supertonic"
			? ".deps-supertonic"
			: engine === "phonon"
				? ".deps-ptts"
				: ".deps-qwen-tts",
	);
	const packages =
		engine === "supertonic"
			? ["supertonic", "soundfile"]
			: engine === "phonon"
				? ["ptts", "soundfile"]
				: ["qwen-tts", "soundfile", "torch"];
	if (existsSync(py) && existsSync(marker)) {
		return py;
	}

	if (installPromise) return installPromise;

	installPromise = (async () => {
		const useUv = await hasCommand("uv");
		if (useUv) {
			if (!existsSync(py)) {
				await runCommand("uv", ["venv", VENV_DIR(), "--python", "3.12"], 120_000);
			}
			await runCommand("uv", ["pip", "install", "--python", py, ...packages], 600_000);
		} else {
			const hasPy = await hasCommand("python3");
			if (!hasPy) {
				throw new Error(
					"Internal TTS runtime requires 'uv' or Python 3. Install uv (https://docs.astral.sh/uv/) and retry.",
				);
			}
			if (!existsSync(py)) {
				await runCommand("python3", ["-m", "venv", VENV_DIR()], 120_000);
			}
			await runCommand(py, ["-m", "pip", "install", ...packages], 600_000);
		}
		writeFileSync(marker, new Date().toISOString(), "utf8");
		return py;
	})().finally(() => {
		installPromise = null;
	});

	return installPromise;
}

function resetIdleTimer(): void {
	if (idleTimer) clearTimeout(idleTimer);
	idleTimer = setTimeout(() => {
		stopLocalTtsWorker();
	}, IDLE_TIMEOUT_MS);
}

export function stopLocalTtsWorker(): void {
	if (idleTimer) {
		clearTimeout(idleTimer);
		idleTimer = null;
	}
	if (worker) {
		const proc = worker;
		worker = null;
		try {
			proc.kill("SIGTERM");
		} catch {
			// ignore
		}
	}
	for (const [, call] of pending) {
		call.reject(new Error("Internal TTS worker stopped."));
	}
	pending.clear();
}

function ensureWorker(pythonPath: string): ChildProcessWithoutNullStreams {
	if (worker && !worker.killed) {
		resetIdleTimer();
		return worker;
	}
	const hfToken = readHfToken();
	const proc = spawn(pythonPath, [WORKER_SCRIPT()], {
		stdio: ["pipe", "pipe", "pipe"],
		env: { ...process.env, ...(hfToken ? { HF_TOKEN: hfToken } : {}) },
	});
	worker = proc;
	const rl = createInterface({ input: proc.stdout });
	rl.on("line", (line) => {
		try {
			const msg = JSON.parse(line) as {
				id?: number;
				ok?: boolean;
				audioBase64?: string;
				mimeType?: string;
				error?: string;
			};
			if (typeof msg.id !== "number") return;
			const call = pending.get(msg.id);
			if (!call) return;
			pending.delete(msg.id);
			if (msg.ok && msg.audioBase64) {
				call.resolve({
					audioBase64: msg.audioBase64,
					mimeType: msg.mimeType || "audio/wav",
				});
			} else {
				call.reject(new Error(msg.error || "Internal TTS synthesis failed."));
			}
		} catch {
			// Ignore non-JSON stdout noise from underlying ML libs.
		}
	});
	proc.on("close", (code) => {
		if (worker === proc) worker = null;
		for (const [, call] of pending) {
			call.reject(new Error(`Internal TTS worker exited (${code ?? -1}).`));
		}
		pending.clear();
	});
	resetIdleTimer();
	return proc;
}

export async function synthesizeLocalTts(params: {
	modelId: string;
	voice: string;
	language: "auto" | "es" | "en";
	input: string;
}): Promise<{ audioBase64: string; mimeType: string }> {
	const spec = findTtsModelSpec(params.modelId);
	if (!spec) {
		throw new Error(`Unknown internal TTS model: ${params.modelId}`);
	}
	if (!isTtsModelInstalled(params.modelId)) {
		throw new Error(`Model '${spec.name}' is not downloaded yet. Click Download first.`);
	}
	const isSupertonic = params.modelId === "supertonic-3";
	const isPhonon = params.modelId.startsWith("phonon-40m-");
	const isQwen = params.modelId.startsWith("qwen3-tts-");
	if (!isSupertonic && !isPhonon && !isQwen) {
		throw new Error(
			`Internal playback for '${spec.name}' is not enabled yet. Select Phonon 40M, Supertonic 3, or Qwen3-TTS 0.6B/1.7B for local playback.`,
		);
	}
	const pythonPath = await ensurePythonEnv(
		isSupertonic ? "supertonic" : isPhonon ? "phonon" : "qwen",
	);
	const proc = ensureWorker(pythonPath);
	const id = nextId++;

	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			pending.delete(id);
			reject(new Error("Internal TTS synthesis timed out."));
		}, 120_000);
		pending.set(id, {
			resolve: (res) => {
				clearTimeout(timer);
				resetIdleTimer();
				resolve(res);
			},
			reject: (err) => {
				clearTimeout(timer);
				resetIdleTimer();
				reject(err);
			},
		});
		const payload = JSON.stringify({
			id,
			modelId: params.modelId,
			modelDir: getTtsModelDir(params.modelId),
			text: params.input,
			speaker: params.voice || spec.speakers[0] || "Vivian",
			language: params.language,
		});
		proc.stdin.write(`${payload}\n`);
	});
}
