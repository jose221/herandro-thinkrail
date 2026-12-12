/**
 * The uid/gid the sandbox uses for the workspace. Matching the host user keeps
 * bind-mounted files writable on Linux, where Docker does not remap ownership.
 * Root is avoided; the image's sandbox user (1000) is the fallback.
 */
export interface SandboxIdentity {
	uid: number;
	gid: number;
}

export function sandboxIdentity(): SandboxIdentity {
	const uid = process.getuid?.() ?? 0;
	const gid = process.getgid?.() ?? 0;
	if (uid <= 0) return { uid: 1000, gid: 1000 };
	return { uid, gid: gid > 0 ? gid : 1000 };
}

export function sandboxUser(identity: SandboxIdentity = sandboxIdentity()): string {
	return `${identity.uid}:${identity.gid}`;
}
