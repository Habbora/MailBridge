import type Redis from "ioredis";
import { createHash, randomUUID } from "node:crypto";
import { vault } from "./crypto";
// Commit both windows together. A rejected operation must not consume a slot
// in the other window. Return the longest wait and the window that caused it.
const slide = `
local now=tonumber(ARGV[1])
local wait=0
local window=0
for i,k in ipairs(KEYS) do
 redis.call('ZREMRANGEBYSCORE',k,'-inf',now-60000)
 local offset=redis.call('ZCARD',k)-tonumber(ARGV[2+i])
 if offset>=0 then
  local oldest=redis.call('ZRANGE',k,offset,offset,'WITHSCORES')
  local seconds=math.ceil((tonumber(oldest[2])+60000-now)/1000)
  if seconds>wait then wait=seconds window=i end
 end
end
if wait~=0 then return {wait,window} end
for _,k in ipairs(KEYS) do
 redis.call('ZADD',k,now,ARGV[2])
 redis.call('PEXPIRE',k,60000)
end
return {0,0}`;

const scopes = {
	agente: "mcp",
	proposta: "writes",
	criar_pasta: "folderCreation",
	mover_mensagens: "moves",
	conta: "imap",
	simultaneas: "concurrency",
	smtp: "smtp",
	http: "http",
	invalido: "http",
	mcp: "httpGlobal",
} as const;
type LimitScope =
	(typeof scopes)[keyof typeof scopes] | "monthly" | "reservation" | "other";

export class Limite extends Error {
	constructor(
		public readonly segundos: number,
		public readonly scope: LimitScope = "other",
		public readonly category?: "queries" | "changes" | "sentEmails",
	) {
		super("Limite de uso atingido. Tente novamente em " + segundos + " s.");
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
	function numero(nome, padrao, max, min = 1) {
		const n = Number(env[nome] ?? padrao);
		if (!Number.isSafeInteger(n) || n < min || n > max)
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
	const writeCaps = new Map([
		["mover_mensagens", numero("MOVIMENTACOES_POR_MINUTO", 0, 100, 0)],
		["criar_pasta", numero("CRIACOES_POR_MINUTO", 0, 100, 0)],
	]);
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
	function bloquear(s: number, ownerId: string, tipo: string) {
		activity(ownerId).bloqueios++;
		throw new Limite(
			s,
			Object.hasOwn(scopes, tipo)
				? scopes[tipo as keyof typeof scopes]
				: "other",
		);
	}
	async function consumir(
		tipo: string,
		id: string,
		max = limites[tipo],
		ownerId = tenant,
		operation?: string,
	) {
		const cap = tipo === "proposta" && operation && writeCaps.get(operation);
		const keys = [prefix + tipo + ":" + id];
		if (cap) keys.push(prefix + tipo + ":" + operation + ":" + id);
		const [wait, window] = (await redis.eval(
			slide,
			keys.length,
			...keys,
			String(agora()),
			randomUUID(),
			String(max),
			...(cap ? [String(cap)] : []),
		)) as [number, number];
		if (wait > 0)
			bloquear(wait, ownerId, window === 2 && operation ? operation : tipo);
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
		if (shared.active >= limites.simultaneas || n >= 2)
			bloquear(1, ownerId, "simultaneas");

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
