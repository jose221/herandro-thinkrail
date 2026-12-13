import { expect, test } from "bun:test";
import { checkReadonlyCommand, isSafeAllowEntry } from "./policy";

test("read-only accepts allow-listed commands and harmless filters", () => {
	expect(checkReadonlyCommand("docker ps").ok).toBe(true);
	expect(checkReadonlyCommand("docker logs --tail=100 evolution-api").ok).toBe(true);
	expect(checkReadonlyCommand("journalctl -u nginx -n 50 | grep error | tail -5").ok).toBe(true);
	expect(checkReadonlyCommand("df -h").ok).toBe(true);
});

test("read-only rejects chaining, substitution, redirection and unknown commands", () => {
	for (const command of [
		"docker ps; rm -rf /",
		"docker ps && reboot",
		"docker logs $(cat /etc/shadow)",
		"docker ps `id`",
		"ls > /tmp/x",
		"ls\nrm -rf /",
		"cat /etc/shadow",
		"tail /app/.env",
		"ls ../../etc",
		"docker exec -it app sh",
		"docker psx",
		"ls | sh",
		"ls | xargs rm",
		"",
	]) {
		expect(checkReadonlyCommand(command).ok).toBe(false);
	}
});

test("extra prefixes extend the allow-list but cannot carry shell syntax", () => {
	expect(checkReadonlyCommand("cat /var/log/app.log", ["cat /var/log/"]).ok).toBe(true);
	expect(checkReadonlyCommand("cat /etc/passwd", ["cat /var/log/"]).ok).toBe(false);
	expect(isSafeAllowEntry("cat /var/log/")).toBe(true);
	expect(isSafeAllowEntry("cat x; rm y")).toBe(false);
	expect(isSafeAllowEntry("a | b")).toBe(false);
});
