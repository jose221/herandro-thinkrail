import type { ToolRevealPush } from "@thinkrail/contracts";

export type ToolRevealPublisher = (push: ToolRevealPush) => void;

let toolRevealPublisher: ToolRevealPublisher | null = null;

export function setToolRevealPublisher(publisher: ToolRevealPublisher | null): void {
	toolRevealPublisher = publisher;
}

export function publishToolReveal(push: ToolRevealPush): void {
	toolRevealPublisher?.(push);
}
