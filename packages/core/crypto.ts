import {
	createHash,
	createCipheriv,
	createDecipheriv,
	randomBytes,
} from "node:crypto";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
export const hash = (value: string) =>
	createHash("sha256").update(value).digest("hex");
export const token = () => randomBytes(32).toString("hex");
export function secrets(dir: string) {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	function get(name: string) {
		const path = dir + "/" + name;
		if (!existsSync(path) && !existsSync(dir + "/base.enc"))
			writeFileSync(path, token(), { flag: "wx", mode: 0o600 });
		const value = readFileSync(path, "utf8").trim();
		if (!/^[0-9a-f]{64}$/.test(value)) throw Error("Chave inválida");
		return value;
	}
	return {
		admin: process.env.MAILBRIDGE_ADMIN_HASH ? undefined : get("admin"),
		key: get("chave"),
	};
}
export function vault(secret: string) {
	const key = Buffer.from(secret, "hex");
	return {
		seal(value: unknown, context: string) {
			const iv = randomBytes(12),
				enc = createCipheriv("aes-256-gcm", key, iv);
			enc.setAAD(Buffer.from(context));
			const data = Buffer.concat([
				enc.update(JSON.stringify(value)),
				enc.final(),
			]);
			return Buffer.concat([iv, enc.getAuthTag(), data]).toString("base64");
		},
		open(text: string, context = "") {
			const raw = Buffer.from(text, "base64");
			const dec = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
			if (context) dec.setAAD(Buffer.from(context));
			dec.setAuthTag(raw.subarray(12, 28));
			return JSON.parse(
				Buffer.concat([dec.update(raw.subarray(28)), dec.final()]).toString(),
			);
		},
	};
}
