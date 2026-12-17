import { test, expect } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { randomUUID, createCipheriv, randomBytes } from "node:crypto";
import { repository, root } from "../../packages/db";
import { vault, token, hash } from "../../packages/core/crypto";
test("cofre antigo preserva permissões, credenciais, histórico, fila e IDs", async () => {
	const pg = new PGlite();
	try {
		const key = token(),
			agentToken = token(),
			admin = token();
		const db = repository(drizzle(pg) as any, key);
		await db.schema();
		const id = randomUUID(),
			a = randomUUID();
		const state = {
			contas: [
				{
					id,
					host: "imap.example.com",
					email: "a@example.com",
					senha: "senha-ficticia",
				},
			],
			agentes: [
				{
					id: a,
					nome: "teste",
					hash: hash(agentToken),
					ler: true,
					contas: [id],
				},
			],
			fila: [
				{
					id: randomUUID(),
					agente: a,
					conta: id,
					para: "b@example.com",
					texto: "texto",
					assunto: "assunto",
				},
			],
			historico: [
				{
					quando: new Date().toISOString(),
					acao: "listar",
					agente: "teste",
					ok: true,
				},
			],
		};
		const iv = randomBytes(12);
		const c = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
		const encoded = Buffer.concat([c.update(JSON.stringify(state)), c.final()]);
		const raw = Buffer.concat([iv, c.getAuthTag(), encoded]).toString("base64");
		await db.create("Principal", admin, root, vault(key).open(raw));
		expect(await db.read(root, true)).toEqual(state);
		expect((await db.agent(agentToken))?.tenant).toEqual(root);
		expect(
			JSON.stringify(await pg.query("select * from mailboxes")),
		).not.toContain("senha-ficticia");
		await expect(db.create("Principal", admin, root, state)).rejects.toThrow();
		expect(await db.read(root, true)).toEqual(state);
	} finally {
		await pg.close();
	}
}, 60000);
