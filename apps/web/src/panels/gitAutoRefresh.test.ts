import { expect, test } from "bun:test";
import { GIT_AUTO_REFRESH_MS, startGitAutoRefresh } from "./gitAutoRefresh";

function fakeClock() {
	const tasks: Array<{ run: () => void; ms: number }> = [];
	return {
		tasks,
		schedule: (run: () => void, ms: number) => {
			const task = { run, ms };
			tasks.push(task);
			return task;
		},
		cancel: (handle: unknown) => {
			const index = tasks.indexOf(handle as (typeof tasks)[number]);
			if (index >= 0) tasks.splice(index, 1);
		},
		tick: () => {
			tasks.shift()?.run();
		},
	};
}

const settle = async () => {
	await Promise.resolve();
	await Promise.resolve();
};

test("auto refresh waits a minute and schedules the next run only after the previous settles", async () => {
	const clock = fakeClock();
	let refreshes = 0;
	let release = () => {};
	const stop = startGitAutoRefresh({
		refresh: () => {
			refreshes += 1;
			return new Promise<void>((resolve) => {
				release = resolve;
			});
		},
		visible: () => true,
		busy: () => false,
		schedule: clock.schedule,
		cancel: clock.cancel,
	});

	expect(clock.tasks).toHaveLength(1);
	expect(clock.tasks[0]?.ms).toBe(GIT_AUTO_REFRESH_MS);

	clock.tick();
	expect(refreshes).toBe(1);
	expect(clock.tasks).toHaveLength(0);

	release();
	await settle();
	expect(clock.tasks).toHaveLength(1);
	expect(clock.tasks[0]?.ms).toBe(GIT_AUTO_REFRESH_MS);
	stop();
});

test("auto refresh skips a hidden pane or a busy repository and keeps its cadence", () => {
	const clock = fakeClock();
	let refreshes = 0;
	let visible = true;
	let busy = false;
	const stop = startGitAutoRefresh({
		refresh: () => {
			refreshes += 1;
		},
		visible: () => visible,
		busy: () => busy,
		schedule: clock.schedule,
		cancel: clock.cancel,
	});

	visible = false;
	clock.tick();
	expect(refreshes).toBe(0);
	expect(clock.tasks).toHaveLength(1);

	visible = true;
	busy = true;
	clock.tick();
	expect(refreshes).toBe(0);
	expect(clock.tasks).toHaveLength(1);

	busy = false;
	clock.tick();
	expect(refreshes).toBe(1);
	stop();
});

test("stopping auto refresh cancels the pending slot", () => {
	const clock = fakeClock();
	let refreshes = 0;
	const stop = startGitAutoRefresh({
		refresh: () => {
			refreshes += 1;
		},
		visible: () => true,
		busy: () => false,
		schedule: clock.schedule,
		cancel: clock.cancel,
	});
	stop();
	expect(clock.tasks).toHaveLength(0);
	clock.tick();
	expect(refreshes).toBe(0);
});
