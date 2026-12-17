import type { FileExecutableRun, FileExecutableRunStatus } from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useEffect, useState } from "react";

export const RUN_STATUS_KEYS = {
	starting: "executables.runs.status.starting",
	running: "executables.runs.status.running",
	exited: "executables.runs.status.exited",
	error: "executables.runs.status.error",
	stopped: "executables.runs.status.stopped",
} as const satisfies Record<FileExecutableRunStatus, MessageKey>;

export function isRunActive(run: Pick<FileExecutableRun, "status"> | null | undefined): boolean {
	return run?.status === "running" || run?.status === "starting";
}

export function runDurationMs(run: FileExecutableRun, now: number): number {
	const end = run.finishedAt ?? (isRunActive(run) ? now : run.startedAt);
	return Math.max(0, end - run.startedAt);
}

export function useRunClock(active: boolean): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [active]);
	return now;
}
