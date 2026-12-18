let resolver: ((sessionId: string) => string | undefined) | null = null;

export function setAcpSessionWorkspaceResolver(
	fn: ((sessionId: string) => string | undefined) | null,
): void {
	resolver = fn;
}

export function acpSessionWorkspaceId(sessionId: string): string | undefined {
	return resolver?.(sessionId);
}
