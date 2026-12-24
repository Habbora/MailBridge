import { test, expect } from "bun:test";
import Redis from "ioredis-mock";
import { controle, Limite } from "../../packages/core/control";
import { limitFailure } from "../../packages/core/mcp-errors";
import { token } from "../../packages/core/crypto";
test("criação e movimento compartilham uma janela móvel e o agente recebe os 11 segundos restantes", async () => {
	const redis = new Redis();
	let now = 0;
	const c = controle(
		redis,
		token(),
		token(),
		{
			...process.env,
			PROPOSTAS_POR_MINUTO: "5",
		},
		() => now,
	);
	try {
		for (let i = 0; i < 5; i++) await c.consumir("proposta", "agent");
		now = 49_000;
		const limit = await c.consumir("proposta", "agent").catch((e) => e);
		expect(limit).toBeInstanceOf(Limite);
		const result = limitFailure(limit, "create_folder");
		expect(result.structuredContent).toMatchObject({
			scope: "writes",
			code: "RATE_LIMITED",
			retryAfterSeconds: 11,
			retryable: true,
		});
		expect(result.content[0].text).toContain("11 seconds");
		await c.consumir("proposta", "other");
		now = 60_000;
		await c.consumir("proposta", "agent");
		expect(c.resumo().bloqueios).toBe(1);
	} finally {
		redis.disconnect();
	}
});

test("limites opcionais separam movimentos e criação dentro do teto de escritas", async () => {
	const redis = new Redis();
	let now = 0;
	const c = controle(
		redis,
		token(),
		token(),
		{
			...process.env,
			PROPOSTAS_POR_MINUTO: "5",
			MOVIMENTACOES_POR_MINUTO: "3",
			CRIACOES_POR_MINUTO: "1",
		},
		() => now,
	);
	const write = (op: string) =>
		c.consumir("proposta", "agent", undefined, "owner", op);
	try {
		for (let i = 0; i < 3; i++) await write("mover_mensagens");
		now = 49_000;
		await expect(write("mover_mensagens")).rejects.toMatchObject({
			scope: "moves",
			segundos: 11,
		});
		await write("criar_pasta");
		await expect(write("criar_pasta")).rejects.toMatchObject({
			scope: "folderCreation",
			segundos: 60,
		});
		await write("salvar_rascunho");
		await expect(write("salvar_rascunho")).rejects.toMatchObject({
			scope: "writes",
			segundos: 11,
		});
		await expect(write("criar_pasta")).rejects.toMatchObject({
			scope: "folderCreation",
			segundos: 60,
		});
		now = 60_000;
		await write("mover_mensagens");
	} finally {
		redis.disconnect();
	}
});

test("o mesmo conjunto de cinco UIDs em lote deixa espaço para criar uma pasta", async () => {
	const redis = new Redis();
	async function simulate(groups: number[][]) {
		let now = 0,
			calls = 0,
			wait = 0;
		const moved: number[] = [];
		const c = controle(
			redis,
			token(),
			token(),
			{
				...process.env,
				PROPOSTAS_POR_MINUTO: "5",
				MOVIMENTACOES_POR_MINUTO: "0",
				CRIACOES_POR_MINUTO: "0",
			},
			() => now,
		);
		const call = (tool: string) => {
			calls++;
			return c.consumir("proposta", "agent", undefined, "owner", tool);
		};
		for (const uids of groups) {
			await call("mover_mensagens");
			moved.push(...uids);
		}
		now = 49_000;
		try {
			await call("criar_pasta");
		} catch (e) {
			if (!(e instanceof Limite)) throw e;
			wait = e.segundos;
			now += wait * 1000;
			await call("criar_pasta");
		}
		return { moved, calls, wait };
	}
	try {
		const moved = [1, 2, 3, 4, 5];
		expect(await simulate(moved.map((uid) => [uid]))).toEqual({
			moved,
			calls: 7,
			wait: 11,
		});
		expect(await simulate([moved])).toEqual({ moved, calls: 2, wait: 0 });
	} finally {
		redis.disconnect();
	}
});

test("um bloqueio IMAP após a prévia não executa o movimento", async () => {
	const redis = new Redis();
	let now = 0,
		moves = 0;
	const c = controle(
		redis,
		token(),
		token(),
		{
			...process.env,
			IMAP_POR_MINUTO: "1",
		},
		() => now,
	);
	try {
		const move = () =>
			c.consultar("box", "mover_mensagens", [], () => ++moves, false);
		await c.consultar("box", "mover_mensagens", [], () => "preview", false);
		now = 49_000;
		await expect(move()).rejects.toMatchObject({ scope: "imap", segundos: 11 });
		expect(moves).toBe(0);
		now = 60_000;
		await move();
		expect(moves).toBe(1);
	} finally {
		redis.disconnect();
	}
});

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
