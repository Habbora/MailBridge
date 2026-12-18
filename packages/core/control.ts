import type Redis from "ioredis";
import { randomUUID } from "node:crypto";
import { vault } from "./crypto";
const slide = `
local k=KEYS[1]
local now=tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE',k,'-inf',now-60000)
if redis.call('ZCARD',k)>=tonumber(ARGV[2]) then
 local oldest=redis.call('ZRANGE',k,0,0,'WITHSCORES')
 return math.ceil((tonumber(oldest[2])+60000-now)/1000)
end
redis.call('ZADD',k,now,ARGV[3])
redis.call('PEXPIRE',k,60000)
return 0`;
import { createHash } from "node:crypto";

export class Limite extends Error {
	constructor(public segundos: number) {
		super("Limite de uso atingido. Tente novamente em " + segundos + " s.");
		this.segundos = segundos;
	}
}

export function controle(
	redis: Redis,
	key: string,
	tenant: string,
	env = process.env,
	agora = Date.now,
	shared = { active: 0 },
) {
	const { open, seal } = vault(key);
	const prefix = "habbora:" + tenant + ":";
	const cachePrefix = prefix + randomUUID() + ":";
	function numero(nome, padrao, max) {
		const n = Number(env[nome] ?? padrao);
		if (!Number.isSafeInteger(n) || n < 1 || n > max)
			throw Error("Valor inválido para " + nome);
		return n;
	}
	const limites = {
		agente: numero("MCP_POR_MINUTO", 60, 10000),
		conta: numero("IMAP_POR_MINUTO", 30, 10000),
		proposta: numero("PROPOSTAS_POR_MINUTO", 5, 100),
		simultaneas: numero("IMAP_SIMULTANEAS", 8, 64),
		ttl: numero("CACHE_SEGUNDOS", 20, 300),
	};
	const cache = new Map(),
		pendentes = new Map(),
		ativos = new Map();
	let bytes = 0,
		proximaLimpeza = 0;
	// Limits still guard shared resources. Only the caller's activity is visible.
	const emptyStats = () => ({
		acertos: 0,
		agrupadas: 0,
		bloqueios: 0,
		consultas: 0,
		ativas: 0,
	});
	const byOwner = new Map<string, ReturnType<typeof emptyStats>>();
	function activity(ownerId: string) {
		let stats = byOwner.get(ownerId);
		if (!stats) {
			stats = emptyStats();
			byOwner.set(ownerId, stats);
		}
		return stats;
	}
	function limpar(t) {
		if (t < proximaLimpeza) return;
		proximaLimpeza = t + 1000;
		for (const [k, v] of cache) if (v.ate <= t) remover(k);
	}
	function bloquear(s, ownerId: string) {
		activity(ownerId).bloqueios++;
		throw new Limite(s);
	}
	async function consumir(
		tipo: string,
		id: string,
		max = limites[tipo],
		ownerId = tenant,
	) {
		const wait = Number(
			await redis.eval(
				slide,
				1,
				prefix + tipo + ":" + id,
				String(agora()),
				String(max),
				randomUUID(),
			),
		);
		if (wait > 0) bloquear(wait, ownerId);
	}
	function remover(k) {
		bytes -= cache.get(k).size;
		cache.delete(k);
		void redis.del(cachePrefix + k).catch(() => {});
	}
	function invalidar(id) {
		for (const [k, v] of cache) if (v.id === id) remover(k);
		for (const [k, v] of pendentes) if (v.id === id) pendentes.delete(k);
	}
	async function consultar(
		id,
		op,
		args,
		executar,
		usarCache = true,
		ownerId = tenant,
	) {
		const stats = activity(ownerId);
		const t = agora();
		limpar(t);
		const reutilizar =
			usarCache && id && ["status", "listar", "buscar", "anexos"].includes(op);
		const k =
			reutilizar &&
			createHash("sha256")
				.update(JSON.stringify([ownerId, id, op, args]))
				.digest("hex");
		const entrada = cache.get(k);
		if (entrada?.ate > t) {
			const raw = await redis.get(cachePrefix + k);
			if (raw && cache.get(k) === entrada) {
				stats.acertos++;
				cache.delete(k);
				cache.set(k, entrada);
				return open(raw, cachePrefix + k);
			}
		}
		if (entrada && cache.get(k) === entrada) remover(k);
		if (pendentes.has(k)) {
			stats.agrupadas++;
			return pendentes.get(k).promise;
		}
		const n = ativos.get(id) ?? 0;
		if (shared.active >= limites.simultaneas || n >= 2) bloquear(1, ownerId);

		ativos.set(id, n + 1);
		shared.active++;
		stats.ativas++;
		const tarefa = {
			id,
			promise: Promise.resolve().then(async () => {
				if (id) await consumir("conta", id, limites.conta, ownerId);
				stats.consultas++;
				return executar();
			}),
		};
		if (k) pendentes.set(k, tarefa);
		try {
			const dados = await tarefa.promise;
			if (k && pendentes.get(k) === tarefa) {
				const size = Buffer.byteLength(JSON.stringify(dados));
				if (size <= 262144) {
					await redis.set(
						cachePrefix + k,
						seal(dados, cachePrefix + k),
						"EX",
						limites.ttl,
					);
					if (pendentes.get(k) !== tarefa) return dados;
					while (cache.size >= 256 || bytes + size > 8388608)
						remover(cache.keys().next().value);
					cache.set(k, {
						id,
						ownerId,
						size,
						ate: agora() + limites.ttl * 1000,
					});
					bytes += size;
				}
			}
			return dados;
		} finally {
			if (pendentes.get(k) === tarefa) pendentes.delete(k);
			shared.active--;
			stats.ativas--;
			const restantes = ativos.get(id) - 1;
			if (restantes) ativos.set(id, restantes);
			else ativos.delete(id);
		}
	}
	function resumo(ownerId = tenant) {
		limpar(agora());
		let entradas = 0,
			ownBytes = 0;
		for (const item of cache.values()) {
			if (item.ownerId !== ownerId) continue;
			entradas++;
			ownBytes += item.size;
		}
		return {
			...(byOwner.get(ownerId) ?? emptyStats()),
			limites,
			entradas,
			bytes: ownBytes,
		};
	}
	return { consumir, consultar, invalidar, resumo };
}
