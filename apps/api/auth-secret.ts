import { join } from "node:path";
import { existsSync, lstatSync, readFileSync } from "node:fs";

// A deployment may mount the session secret alongside the other database
// keys instead of passing it through the service manager's environment.
export function authSecret(env: Record<string, string | undefined>) {
	if (env.BETTER_AUTH_SECRET) return env.BETTER_AUTH_SECRET;
	const file = join(env.DATA_DIR ?? "dados", "better-auth.secret");
	if (!existsSync(file)) return;
	const meta = lstatSync(file);
	if (
		!meta.isFile() ||
		meta.size > 4096 ||
		(process.platform !== "win32" && (meta.mode & 0o077) !== 0)
	)
		throw Error("Verifique o arquivo privado de autenticação.");
	const value = readFileSync(file, "utf8").trim();
	if (value.length < 32 || /[\r\n\0]/.test(value))
		throw Error("Chave de autenticação inválida.");
	return value;
}
