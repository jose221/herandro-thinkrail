import type { BranchList } from "@thinkrail/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { getTransport } from "../transport";

const NO_BRANCHES: BranchList = { local: [], remote: [], defaultBranch: "" };

/** Primary branches (`main`, `master`, or the remote default branch) cannot be renamed. */
export function isProtectedBranch(branch: string, defaultBranch = ""): boolean {
	const lower = branch.trim().toLowerCase();
	if (!lower) return true;
	if (lower === "main" || lower === "master") return true;
	return Boolean(defaultBranch) && lower === defaultBranch.trim().toLowerCase();
}

/** Live input sanitizer: lowercases, strips accents, converts spaces/underscores to hyphens. */
export function normalizeBranchNameDraft(raw: string): string {
	return raw
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase()
		.replace(/[\s_]+/g, "-")
		.replace(/[^a-z0-9./-]+/g, "-")
		.replace(/\.{2,}/g, ".")
		.replace(/\/+/g, "/")
		.replace(/-+/g, "-")
		.replace(/^[./-]+/g, "");
}

/** Final branch name sanitizer applied on submit (matches server `normalizeBranchName`). */
export function normalizeBranchName(raw: string): string {
	return normalizeBranchNameDraft(raw)
		.split("/")
		.map((segment) => segment.replace(/^[.-]+|[.-]+$/g, "").replace(/\.lock$/i, ""))
		.filter((segment) => segment.length > 0)
		.join("/")
		.replace(/^[./-]+|[./-]+$/g, "");
}

async function listBranchesOrEmpty(projectId: string): Promise<BranchList | null> {
	try {
		return await getTransport().request("git.listBranches", { projectId });
	} catch {
		return null;
	}
}

export function useBranchList(
	projectId: string | null,
	onLoaded?: (list: BranchList) => void,
): { branches: BranchList | null; failed: boolean; refreshing: boolean; refresh: () => void } {
	const [branches, setBranches] = useState<BranchList | null>(null);
	const [failed, setFailed] = useState(false);
	const [refreshing, setRefreshing] = useState(false);
	const latestOnLoaded = useRef(onLoaded);
	latestOnLoaded.current = onLoaded;
	const generation = useRef(0);

	useEffect(() => {
		const mine = ++generation.current;
		setBranches(null);
		setFailed(false);
		setRefreshing(false);
		if (!projectId) return;
		void listBranchesOrEmpty(projectId).then((loaded) => {
			if (generation.current !== mine) return;
			const list = loaded ?? NO_BRANCHES;
			setBranches(list);
			setFailed(loaded === null);
			latestOnLoaded.current?.(list);
		});
		return () => {
			generation.current += 1;
		};
	}, [projectId]);

	const refresh = useCallback(() => {
		if (!projectId) return;
		const mine = ++generation.current;
		setRefreshing(true);
		getTransport()
			.request("git.listBranches", { projectId })
			.then((list) => {
				if (generation.current !== mine) return;
				setBranches(list);
				setFailed(false);
			})
			.catch(() => {})
			.finally(() => {
				if (generation.current === mine) setRefreshing(false);
			});
	}, [projectId]);

	return { branches, failed, refreshing, refresh };
}
