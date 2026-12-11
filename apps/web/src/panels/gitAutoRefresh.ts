export const GIT_AUTO_REFRESH_MS = 60_000;

interface GitAutoRefreshOptions {
	refresh: () => Promise<unknown> | unknown;
	visible: () => boolean;
	busy: () => boolean;
	intervalMs?: number;
	schedule?: (run: () => void, ms: number) => unknown;
	cancel?: (handle: unknown) => void;
}

/**
 * Runs one refresh at a time, on a fixed cadence, and only while the pane is on screen and no
 * other Git action owns the repository. The next slot is planned after the refresh settles, so a
 * slow fetch can never stack a second one behind it.
 */
export function startGitAutoRefresh(options: GitAutoRefreshOptions): () => void {
	const interval = options.intervalMs ?? GIT_AUTO_REFRESH_MS;
	const schedule =
		options.schedule ?? ((run: () => void, ms: number) => globalThis.setTimeout(run, ms));
	const cancel =
		options.cancel ??
		((handle: unknown) =>
			globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>));
	let stopped = false;
	let running = false;
	let handle: unknown;

	const plan = () => {
		if (!stopped) handle = schedule(tick, interval);
	};
	const settle = () => {
		running = false;
		plan();
	};
	const tick = () => {
		if (stopped) return;
		if (running || !options.visible() || options.busy()) {
			plan();
			return;
		}
		running = true;
		void new Promise((resolve) => resolve(options.refresh())).then(settle, settle);
	};

	plan();
	return () => {
		stopped = true;
		cancel(handle);
	};
}
