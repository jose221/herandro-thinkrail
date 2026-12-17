import { RiStopLine } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { resolveFont, watchFont } from "@thinkrail/ui/fonts";
import { onThemeSwap } from "@thinkrail/ui/theme";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebFontsAddon } from "@xterm/addon-web-fonts";
import { Terminal as XTerm } from "@xterm/xterm";
import { useEffect, useMemo, useRef, useState } from "react";
import "@xterm/xterm/css/xterm.css";
import { formatElapsed } from "../chat/SessionStatsBar";
import { type QuietScrollEdges, QuietScrollFrame } from "../components/QuietScrollArea";
import { fileName } from "../lib";
import { stripAnsiDim } from "../panels/terminalContrast";
import {
	readTerminalTheme,
	terminalHighContrastEnabled,
	terminalMinimumContrastRatio,
} from "../panels/terminalPresentation";
import { stopExecutableRun } from "./actions";
import { PlacementIcon, RunStatusIcon, useExecutablesSubscription } from "./ExecutablesBar";
import { isRunActive, RUN_STATUS_KEYS, runDurationMs, useRunClock } from "./runStatus";
import { useExecutablesStore, workspaceExecutablesState } from "./store";

const NO_OUTPUT: never[] = [];

export default function ExecutableRunTerminal({
	workspaceId,
	runId,
}: {
	workspaceId: string;
	runId: string;
}) {
	const t = useT();
	useExecutablesSubscription(workspaceId);
	const state = useExecutablesStore((store) => workspaceExecutablesState(store, workspaceId));
	const run = state.runs.find((candidate) => candidate.id === runId) ?? null;
	const output = state.outputByRun[runId] ?? NO_OUTPUT;
	const outputText = useMemo(() => output.map((entry) => entry.text).join(""), [output]);
	const active = isRunActive(run);
	const now = useRunClock(active);
	const hostRef = useRef<HTMLDivElement>(null);
	const termRef = useRef<XTerm | null>(null);
	const writtenRef = useRef("");
	const followRef = useRef(true);
	const [scrollEdges, setScrollEdges] = useState<QuietScrollEdges>({
		top: false,
		right: false,
		bottom: false,
		left: false,
	});

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const font = resolveFont("tr-code-terminal");
		const term = new XTerm({
			allowProposedApi: true,
			cursorBlink: false,
			disableStdin: true,
			convertEol: true,
			fontSize: font.size || 13,
			fontFamily: font.family || "monospace",
			fontWeight: font.weight || "normal",
			theme: readTerminalTheme(),
			minimumContrastRatio: terminalMinimumContrastRatio(),
			scrollback: 10000,
		});
		const fit = new FitAddon();
		term.loadAddon(fit);
		try {
			term.loadAddon(new Unicode11Addon());
			term.unicode.activeVersion = "11";
		} catch {}
		const webFonts = new WebFontsAddon(false);
		try {
			term.loadAddon(webFonts);
		} catch {}
		let disposed = false;
		termRef.current = term;
		term.open(host);

		const updateScrollEdges = () => {
			const buffer = term.buffer.active;
			const next = {
				top: buffer.viewportY > 0,
				right: false,
				bottom: buffer.viewportY < buffer.baseY,
				left: false,
			};
			setScrollEdges((current) =>
				current.top === next.top && current.bottom === next.bottom ? current : next,
			);
		};
		const onViewportScroll = term.onScroll(() => {
			followRef.current = term.buffer.active.viewportY >= term.buffer.active.baseY;
			updateScrollEdges();
		});
		const onBufferWrite = term.onWriteParsed(updateScrollEdges);
		const onTerminalResize = term.onResize(updateScrollEdges);

		const applyFit = () => {
			if (disposed || host.clientWidth === 0 || host.clientHeight === 0) return;
			try {
				fit.fit();
			} catch {}
		};
		applyFit();
		requestAnimationFrame(applyFit);
		const resizeObserver = new ResizeObserver(applyFit);
		resizeObserver.observe(host);

		const stopThemeWatch = onThemeSwap(() => {
			term.options.theme = readTerminalTheme();
			term.options.minimumContrastRatio = terminalMinimumContrastRatio();
		});
		const stopFontsWatch = watchFont("tr-code-terminal", ["family", "size", "weight"], (next) => {
			term.options.fontFamily = "monospace";
			term.options.fontFamily = next.family;
			term.options.fontSize = next.size;
			term.options.fontWeight = next.weight;
			applyFit();
		});

		return () => {
			disposed = true;
			resizeObserver.disconnect();
			stopThemeWatch();
			stopFontsWatch();
			onViewportScroll.dispose();
			onBufferWrite.dispose();
			onTerminalResize.dispose();
			webFonts.dispose();
			termRef.current = null;
			writtenRef.current = "";
			term.dispose();
		};
	}, [runId]);

	useEffect(() => {
		const term = termRef.current;
		if (!term) return;
		const previous = writtenRef.current;
		if (outputText === previous) return;
		const strip = terminalHighContrastEnabled() ? stripAnsiDim : (data: string) => data;
		const scrollToBottom = () => {
			if (termRef.current === term && followRef.current) term.scrollToBottom();
		};
		if (outputText.startsWith(previous)) {
			const delta = outputText.slice(previous.length);
			if (delta) term.write(strip(delta), scrollToBottom);
		} else {
			term.reset();
			if (outputText) term.write(strip(outputText), scrollToBottom);
		}
		writtenRef.current = outputText;
		scrollToBottom();
	}, [outputText]);

	const headerStatus = run ? t(RUN_STATUS_KEYS[run.status]) : null;
	return (
		<div
			data-testid="executable-run-terminal"
			data-run-id={runId}
			data-run-status={run?.status ?? "missing"}
			className="flex h-full min-h-0 flex-col bg-container-terminal-bg"
		>
			{run ? (
				<>
					<div className="flex min-w-0 shrink-0 flex-wrap items-center gap-8 border-b border-border-default bg-container-elevated-bg px-12 py-6">
						<span className="flex min-w-0 items-center gap-8">
							<RunStatusIcon status={run.status} className="size-14" />
							<span className="min-w-0 truncate tr-text-ui text-text-default">
								{fileName(run.file)}
							</span>
							<span
								className="flex shrink-0 items-center gap-4 rounded-sm border border-border-default bg-control-bg px-6 py-2 tr-text-metadata text-text-muted"
								title={run.ruleName}
							>
								<PlacementIcon placement={run.placement} className="size-12" />
								{run.placement === "sandbox"
									? t("executables.runs.placement.sandbox")
									: t("executables.runs.placement.host")}
							</span>
						</span>
						<span
							className="min-w-0 flex-1 truncate tr-code-text-small text-text-subtle"
							title={run.command}
						>
							{run.command}
						</span>
						<span className="flex shrink-0 items-center gap-8">
							<span
								data-testid="executable-run-terminal-status"
								className="tr-text-metadata text-text-muted"
							>
								{headerStatus}
							</span>
							<span className="tabular-nums tr-text-metadata text-text-subtle">
								{formatElapsed(t, runDurationMs(run, now))}
							</span>
							{run.exitCode !== undefined ? (
								<span className="rounded-sm bg-control-bg px-6 py-2 tr-text-metadata text-text-muted">
									{t("executables.runs.exitCode", { code: run.exitCode })}
								</span>
							) : null}
							{active ? (
								<Button
									variant="outline"
									size="s"
									iconLeft={RiStopLine}
									data-testid="executable-run-terminal-stop"
									onClick={() => void stopExecutableRun(workspaceId, run.id)}
								>
									{t("executables.runs.stop")}
								</Button>
							) : null}
						</span>
					</div>
					<div className="relative min-h-0 flex-1">
						<QuietScrollFrame
							viewportSelector=".xterm-scrollable-element"
							surface="terminal"
							edges={scrollEdges}
							className="absolute inset-12"
						>
							<div ref={hostRef} className="absolute inset-0" />
						</QuietScrollFrame>
					</div>
				</>
			) : (
				<div className="flex h-full items-center justify-center p-16 text-center tr-text-metadata text-text-muted">
					{state.loaded ? t("executables.runs.terminalUnavailable") : t("executables.loading")}
				</div>
			)}
		</div>
	);
}
