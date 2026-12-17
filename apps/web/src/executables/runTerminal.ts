export const EXECUTABLE_RUN_TAB_PREFIX = "exec-run:";

export function executableRunTabKey(runId: string): string {
	return `${EXECUTABLE_RUN_TAB_PREFIX}${runId}`;
}

export function executableRunIdFromTabKey(tabKey: string): string | null {
	if (!tabKey.startsWith(EXECUTABLE_RUN_TAB_PREFIX)) return null;
	const runId = tabKey.slice(EXECUTABLE_RUN_TAB_PREFIX.length);
	return runId.length > 0 ? runId : null;
}
