import { describe, expect, test } from "bun:test";
import { isProtectedBranch, normalizeBranchName, normalizeBranchNameDraft } from "./branches";

describe("branch helpers", () => {
	test("isProtectedBranch protects main, master, and remote default branch", () => {
		expect(isProtectedBranch("main")).toBe(true);
		expect(isProtectedBranch("Master")).toBe(true);
		expect(isProtectedBranch("develop", "develop")).toBe(true);
		expect(isProtectedBranch("fix/upsell-rate-price", "master")).toBe(false);
	});

	test("normalizeBranchNameDraft keeps trailing slash/hyphen while typing", () => {
		expect(normalizeBranchNameDraft("Fix/")).toBe("fix/");
		expect(normalizeBranchNameDraft("Fix/My Branch ")).toBe("fix/my-branch-");
		expect(normalizeBranchNameDraft("Feature/Corrección de Precio")).toBe(
			"feature/correccion-de-precio",
		);
	});

	test("normalizeBranchName produces clean lowercase git-safe branch names", () => {
		expect(normalizeBranchName("Fix/Upsell Rate Price")).toBe("fix/upsell-rate-price");
		expect(normalizeBranchName("  Feature//Corrección__de  precio..v2.lock/  ")).toBe(
			"feature/correccion-de-precio.v2",
		);
		expect(normalizeBranchName("FIX/upsell-rate-price")).toBe("fix/upsell-rate-price");
	});
});
