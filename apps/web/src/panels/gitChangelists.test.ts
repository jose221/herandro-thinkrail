import { expect, test } from "bun:test";
import {
	changelistMembership,
	createGitChangelist,
	deleteGitChangelist,
	groupGitChangeFiles,
	movePathsToGitChangelist,
	parseGitChangelists,
	renameGitChangelist,
	serializeGitChangelists,
} from "./gitChangelists";

test("changelists move files without losing their default membership", () => {
	const created = createGitChangelist([], "  UI   polish  ");
	expect(created?.list.name).toBe("UI polish");
	if (!created) throw new Error("expected a changelist");
	let lists = created.lists;
	lists = movePathsToGitChangelist(lists, ["a.ts", "b.ts"], created.list.id);
	expect(changelistMembership(lists).get("a.ts")).toBe(created.list.id);

	const second = createGitChangelist(lists, "Docs");
	if (!second) throw new Error("expected a second changelist");
	lists = movePathsToGitChangelist(second.lists, ["a.ts"], second.list.id);
	expect(lists.find((list) => list.id === created.list.id)?.paths).toEqual(["b.ts"]);
	expect(changelistMembership(lists).get("a.ts")).toBe(second.list.id);
	expect(changelistMembership(lists).get("b.ts")).toBe(created.list.id);

	lists = movePathsToGitChangelist(lists, ["a.ts"], null);
	expect(changelistMembership(lists).has("a.ts")).toBe(false);
	expect(lists.every((list) => !list.paths.includes("a.ts"))).toBe(true);
});

test("changelist names are unique and delete only removes the virtual grouping", () => {
	const first = createGitChangelist([], "Fix tests");
	if (!first) throw new Error("expected a changelist");
	expect(createGitChangelist(first.lists, "fix TESTS")).toBeNull();
	const renamed = renameGitChangelist(first.lists, first.list.id, "Bugfix");
	if (!renamed) throw new Error("expected a renamed changelist");
	expect(renamed[0]?.name).toBe("Bugfix");
	expect(renameGitChangelist(renamed, first.list.id, "   ")).toBeNull();
	const withPath = movePathsToGitChangelist(renamed, ["src/a.ts"], first.list.id);
	expect(deleteGitChangelist(withPath, first.list.id)).toEqual([]);
});

test("grouping keeps original file indices and default files first", () => {
	const created = createGitChangelist([], "Feature");
	if (!created) throw new Error("expected a changelist");
	const lists = movePathsToGitChangelist(created.lists, ["b.ts"], created.list.id);
	const groups = groupGitChangeFiles([{ path: "a.ts" }, { path: "b.ts" }, { path: "c.ts" }], lists);
	expect(groups.unassigned.map(({ file }) => file.path)).toEqual(["a.ts", "c.ts"]);
	expect(groups.unassigned.map(({ index }) => index)).toEqual([0, 2]);
	expect(groups.lists[0]?.items).toEqual([{ file: { path: "b.ts" }, index: 1 }]);
});

test("persisted changelists reject malformed or duplicate entries", () => {
	const parsed = parseGitChangelists(
		serializeGitChangelists([
			{ id: "1", name: "One", paths: ["a.ts", "a.ts", "../keep-me-as-path"] },
			{ id: "1", name: "Duplicate id", paths: [] },
			{ id: "2", name: "one", paths: [] },
			{ id: "3", name: "Two", paths: ["a.ts", "b.ts"] },
		]),
	);
	expect(parsed).toEqual([
		{ id: "1", name: "One", paths: ["a.ts", "../keep-me-as-path"] },
		{ id: "3", name: "Two", paths: ["b.ts"] },
	]);
	expect(parseGitChangelists("{not json")).toEqual([]);
});
