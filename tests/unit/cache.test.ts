import { test, expect } from "bun:test";
import Redis from "ioredis-mock";
import { controle, Limite } from "../../packages/core/control";
import { token } from "../../packages/core/crypto";
test("Redis separa espaços, mantém cotas após reinício e não armazena corpos", async () => {
	let now = 100000;
	const redis = new Redis(),
		key = token();
	const start = (tenant: string) =>
		controle(
			redis,
			key,
			tenant,
			{ ...process.env, MCP_POR_MINUTO: "1", CACHE_SEGUNDOS: "20" },
			() => now,
		);
	const a = start("a"),
		b = start("b");
	await a.consumir("agente", "1");
	await expect(start("a").consumir("agente", "1")).rejects.toBeInstanceOf(
		Limite,
	);
	await b.consumir("agente", "1");
	let count = 0;
	const status = () => a.consultar("1", "status", [], () => ++count);
	await Promise.all([status(), status(), status()]);
	expect(await status()).toBe(1);
	expect(a.resumo().agrupadas).toBe(2);
	expect(await b.consultar("1", "status", [], () => ++count)).toBe(2);
	now += 60001;
	await a.consumir("agente", "1");
	expect(await status()).toBe(3);
	a.invalidar("1");
	await a.consultar("1", "ler", [], () => ({ texto: "privado" }));
	expect(a.resumo().entradas).toBe(0);
	redis.disconnect();
});
