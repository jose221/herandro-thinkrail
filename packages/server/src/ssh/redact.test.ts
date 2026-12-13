import { expect, test } from "bun:test";
import { redactOutput } from "./redact";

test("masks sensitive key/value pairs but keeps the key", () => {
	const { text, count } = redactOutput("DB_PASSWORD=hunter2\nAPI_TOKEN: abc123xyz\nNAME=app");
	expect(text).toContain("DB_PASSWORD=[REDACTED]");
	expect(text).toContain("API_TOKEN: [REDACTED]");
	expect(text).toContain("NAME=app");
	expect(count).toBe(2);
});

test("masks private keys, bearer tokens, URL credentials and token shapes", () => {
	const key = "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----";
	expect(redactOutput(key).text).toBe("[REDACTED PRIVATE KEY]");
	expect(redactOutput("Authorization: Bearer abcdefghijklmnop1234").text).not.toContain(
		"abcdefghijklmnop1234",
	);
	expect(redactOutput("postgres://app:s3cret@db:5432/x").text).toBe(
		"postgres://app:[REDACTED]@db:5432/x",
	);
	expect(redactOutput("key AKIAABCDEFGHIJKLMNOP end").text).toBe("key [REDACTED] end");
});

test("masks the host's own stored secret wherever it appears", () => {
	expect(redactOutput("login ok with pa55word!", ["pa55word!"]).text).toBe(
		"login ok with [REDACTED]",
	);
	expect(redactOutput("short abc", ["abc"]).text).toBe("short abc");
});
