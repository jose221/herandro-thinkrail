import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	clearDbHistory,
	deleteDbConnection,
	disconnectAllDatabases,
	explainDbQuery,
	fileDbSecretStore,
	inspectDbSchema,
	listDbConnectionItems,
	listDbHistory,
	redactDbUrl,
	runDbQuery,
	saveDbConnection,
	setDbSecretStoreForTests,
	testDbConnection,
} from "./index";

describe("database module (global store + SQLite lazy pool)", () => {
	let tempDir: string;

	beforeEach(() => {
		tempDir = mkdtempSync(join(tmpdir(), "thinkrail-db-test-"));
		process.env.THINKRAIL_DATA_DIR = tempDir;
		setDbSecretStoreForTests(fileDbSecretStore(join(tempDir, "secrets.json")));
	});

	afterEach(async () => {
		await disconnectAllDatabases();
		delete process.env.THINKRAIL_DATA_DIR;
		rmSync(tempDir, { recursive: true, force: true });
	});

	test("redacts passwords from URLs before returning profiles", () => {
		expect(redactDbUrl("postgresql://admin:s3cr3t@localhost:5432/app")).toBe(
			"postgresql://admin@localhost:5432/app",
		);
	});

	test("lists saved connections lazily without auto-connecting", async () => {
		const dbFile = join(tempDir, "sample.sqlite");
		const saved = await saveDbConnection({
			name: "Local SQLite",
			engine: "sqlite",
			mode: "localhost",
			filePath: dbFile,
		});
		expect(saved.hasPassword).toBe(false);

		const items = listDbConnectionItems();
		expect(items).toHaveLength(1);
		expect(items[0]?.status.state).toBe("disconnected");
	});

	test("validates SSH mode requires an sshHostId", async () => {
		await expect(
			saveDbConnection({
				name: "Remote PG",
				engine: "postgres",
				mode: "ssh",
				database: "app",
			}),
		).rejects.toThrow(/SSH host/i);
	});

	test("connects lazily on query, inspects foreign keys, paginates, explains, and logs history", async () => {
		const dbFile = join(tempDir, "app.sqlite");
		const saved = await saveDbConnection({
			name: "App SQLite",
			engine: "sqlite",
			mode: "localhost",
			filePath: dbFile,
		});

		const ping = await testDbConnection({ id: saved.id });
		expect(ping.ok).toBe(true);
		expect(ping.serverVersion).toContain("SQLite");

		await runDbQuery({
			id: saved.id,
			sql: "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
		});
		await runDbQuery({
			id: saved.id,
			sql: "CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, total REAL, FOREIGN KEY (user_id) REFERENCES users(id))",
		});
		await runDbQuery({
			id: saved.id,
			sql: "INSERT INTO users (id, name) VALUES (1, 'Alice'), (2, 'Bob'), (3, 'Cara')",
		});

		const schema = await inspectDbSchema(saved.id);
		expect(schema.tables.map((t) => t.name).sort()).toEqual(["orders", "users"]);
		expect(schema.foreignKeys).toHaveLength(1);
		expect(schema.foreignKeys[0]?.toTable).toBe("users");

		const page1 = await runDbQuery({
			id: saved.id,
			sql: "SELECT id, name FROM users ORDER BY id",
			limit: 2,
			offset: 0,
		});
		expect(page1.rowCount).toBe(2);
		expect(page1.hasMore).toBe(true);

		const page2 = await runDbQuery({
			id: saved.id,
			sql: "SELECT id, name FROM users ORDER BY id",
			limit: 2,
			offset: 2,
		});
		expect(page2.rowCount).toBe(1);
		expect(page2.hasMore).toBe(false);

		const explain = await explainDbQuery({
			id: saved.id,
			sql: "SELECT * FROM orders WHERE user_id = 1",
		});
		expect(explain.planText.length).toBeGreaterThan(0);

		const history = listDbHistory({ connectionId: saved.id });
		expect(history.length).toBeGreaterThanOrEqual(4);

		clearDbHistory(saved.id);
		expect(listDbHistory({ connectionId: saved.id })).toEqual([]);

		await deleteDbConnection(saved.id);
		expect(listDbConnectionItems()).toEqual([]);
	});
});
