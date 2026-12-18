import { expect, test } from "bun:test";
import { authSecret } from "../../apps/api/auth-secret";
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { token } from "../../packages/core/crypto";

test("a API lê a chave preservada no volume apenas quando não há valor de ambiente", () => {
	const DATA_DIR = mkdtempSync(join(tmpdir(), "mailbridge-auth-"));
	const path = join(DATA_DIR, "better-auth.secret");
	const stored = token(),
		configured = token();
	try {
		expect(authSecret({ DATA_DIR })).toBeUndefined();
		writeFileSync(path, stored + "\n", { mode: 0o600 });
		expect(authSecret({ DATA_DIR })).toBe(stored);
		expect(authSecret({ DATA_DIR, BETTER_AUTH_SECRET: configured })).toBe(
			configured,
		);
		writeFileSync(path, "invalid");
		expect(() => authSecret({ DATA_DIR })).toThrow();
	} finally {
		unlinkSync(path);
		rmdirSync(DATA_DIR);
	}
});
