import { test, expect } from "bun:test";
import Redis from "ioredis-mock";
import { controle, Limite } from "../../packages/core/control";
import { token } from "../../packages/core/crypto";
test("cache, consultas simultâneas e bloqueios não compartilham métricas entre donos", async () => {
	const redis = new Redis();
	const c = controle(redis, token(), token());
	const [a, b] = [token(), token()];
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<string>();
	const baseline = c.resumo(b);
	try {
		const query = () =>
			c.consultar(
				"same",
				"status",
				[],
				() => {
					started.resolve();
					return finish.promise;
				},
				true,
				a,
			);
		const live = query();
		await started.promise;
		const duplicate = query();
		expect(c.resumo(a).ativas).toBe(1);
		expect(c.resumo(a).agrupadas).toBe(1);
		expect(c.resumo(b)).toEqual(baseline);
		expect(c.resumo()).toEqual(baseline);
		finish.resolve("a");
		expect(await Promise.all([live, duplicate])).toEqual(["a", "a"]);
		await c.consumir("agente", "test", 1, a);
		await expect(c.consumir("agente", "test", 1, a)).rejects.toBeInstanceOf(
			Limite,
		);
		expect(c.resumo(a).bloqueios).toBe(1);
		expect(c.resumo(b)).toEqual(baseline);
		expect(await c.consultar("same", "status", [], () => "b", true, b)).toBe(
			"b",
		);
		expect(c.resumo(b).acertos).toBe(0);
		expect(c.resumo(b).entradas).toBe(1);
		expect(c.resumo(a).entradas).toBe(1);
	} finally {
		finish.resolve("a");
		redis.disconnect();
	}
});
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
