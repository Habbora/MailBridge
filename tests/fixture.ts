import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Redis from "ioredis-mock";
import { repository } from "../packages/db";
import { app } from "../apps/api/service";
import { token } from "../packages/core/crypto";
import type { MailBackend, Sender } from "../apps/api/context";
import type { Draft } from "../packages/core/models";
export async function fixture(
	backend?: MailBackend,
	standalone = false,
	send?: Sender,
) {
	const pg = new PGlite();
	const key = token();
	const repo = repository(drizzle(pg) as any, key);
	await repo.schema();
	const admin = token(),
		other = token();
	await repo.create("Principal", admin);
	await repo.create("Outro", other);
	const enviados: Draft[] = [];
	const avisosConexao: Draft[] = [];
	const redis = new Redis();
	await redis.flushall();
	const { api, monitor } = app(
		repo,
		redis,
		key,
		backend ??
			(async (c, op) =>
				op === "resposta"
					? {
							para: "autor@example.com",
							assunto: "Re: Teste",
							referencia: "<1@example.com>",
						}
					: { total: 3, uidValidity: "1", uidNext: 4 }),
		send ??
			(async (_c, d) => {
				if (d.agente === "MailBridge") avisosConexao.push(d);
				else enviados.push(d);
			}),
		standalone,
	);
	api.listen({ port: 0, hostname: "127.0.0.1" });
	const url = new URL("http://127.0.0.1:" + api.server!.port);
	return {
		repo,
		pg,
		key,
		admin,
		other,
		enviados,
		redis,
		avisosConexao,
		url,
		monitor,
		async stop() {
			await api.stop(true);
			redis.disconnect();
			await pg.close();
		},
	};
}
