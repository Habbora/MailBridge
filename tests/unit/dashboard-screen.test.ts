import { expect, test } from "bun:test";
import { token } from "../../packages/core/crypto";
import { fixture } from "../fixture";

test("cada tela recebe apenas seus dados e contadores do dono, mantendo o estado legado", async () => {
	const s = await fixture();
	try {
		const tenant = (await s.repo.tenant(s.admin))!.id;
		const email = "operador@example.org",
			password = token();
		await s.repo.users.create(
			tenant,
			email,
			await Bun.password.hash(password),
			"operator",
		);
		const ownerId = (await s.repo.users.byEmail(email)).id;
		const first = crypto.randomUUID(),
			second = crypto.randomUUID();
		const primary = crypto.randomUUID(),
			peer = crypto.randomUUID(),
			peerAgent = crypto.randomUUID();
		const rawSecret = token();
		const firstAddress = "conta@example.org";
		const draft = "Texto reservado da proposta";
		const now = new Date().toISOString();
		await s.repo.change(tenant, (state) => {
			state.contas.push(
				{
					id: first,
					ownerId,
					email: firstAddress,
					host: "imap.example.org",
					senha: rawSecret,
					smtp: "smtp.example.org",
					monitor: {
						ok: false,
						total: 42,
						uidValidity: "2",
						uidNext: 3,
						quando: now,
					},
					avisos: { assuntos: ["assunto confidencial"], remetentes: [] },
				},
				{
					id: second,
					ownerId,
					email: "outra@example.org",
					host: "imap.example.org",
				},
			);
			state.agentes.push(
				{
					id: primary,
					ownerId,
					contas: [first],
					nome: "Assistente",
					ler: true,
					hash: rawSecret,
					pastas: { [first]: ["Pasta pessoal"] },
				},
				{
					id: crypto.randomUUID(),
					ownerId,
					contas: [second],
					nome: "Outro assistente",
					ler: false,
					hash: token(),
				},
			);
			state.fila.push({
				id: crypto.randomUUID(),
				agente: primary,
				conta: first,
				para: "destinatario@example.org",
				assunto: "Rascunho",
				texto: draft,
			});
			state.contas.push({
				id: peer,
				email: "terceiro@example.org",
				host: "imap.example.org",
			});
			state.agentes.push({
				id: peerAgent,
				contas: [peer],
				nome: "terceiro",
				ler: true,
				hash: token(),
			});
			state.fila.push({
				id: crypto.randomUUID(),
				agente: peerAgent,
				conta: peer,
				para: firstAddress,
				assunto: "terceiro",
				texto: "Proposta de terceiro",
			});
		});
		// Names and addresses can be reused after disconnection. New audit
		// records must identify the owner, mailbox and agent at write time.
		for (const [conta, owner, mailboxId, agentId, agente] of [
			[firstAddress, ownerId, first, primary, "Assistente"],
			["terceiro@example.org", tenant, peer, peerAgent, "terceiro"],
		]) {
			await s.repo.log(tenant, {
				ownerId: owner,
				mailboxId,
				agentId,
				quando: now,
				agente,
				acao: "evento auditado",
				conta,
				ok: true,
			});
		}
		let cookie = "";
		const post = (path: string, body: unknown) =>
			fetch(new URL("/api/" + path, s.url), {
				method: "POST",
				headers: { "x-mailbridge": "panel", cookie },
				body: JSON.stringify(body),
			});
		expect((await post("estado", { screen: "approvals" })).status).toBe(401);
		const login = await post("login", { email, password });
		expect(login.ok).toBeTrue();
		cookie = login.headers.get("set-cookie")!.split(";")[0];
		for (const screen of ["", "all", null, 1, ["accounts"]]) {
			expect((await post("estado", { screen })).status).toBe(400);
		}
		const scopes: Record<string, string[]> = {
			accounts: ["conexoes", "contas", "modelos", "oauth", "trackingPixel"],
			agents: ["contas", "agentes"],
			consent: ["contas"],
			approvals: ["contas", "agentes", "fila"],
			history: ["historico", "envios"],
			alerts: ["contas"],
			usage: ["uso"],
			platform: ["uso"],
			profile: [],
			users: [],
		};
		for (const [screen, fields] of Object.entries(scopes)) {
			const response = await post("estado", { screen });
			expect(response.status).toBe(200);
			expect(response.headers.get("cache-control")).toContain("no-store");
			const state = await response.json();
			expect(Object.keys(state).sort()).toEqual(
				["name", "counts", ...fields].sort(),
			);
			expect(state.counts).toEqual({
				accounts: 2,
				agents: 2,
				approvals: 1,
				failures: 1,
			});
			const text = JSON.stringify(state);
			expect(text).not.toContain("terceiro");
			expect(text).not.toContain(rawSecret);
			expect(text.includes(draft)).toBe(screen === "approvals");
			expect(text.includes("evento auditado")).toBe(screen === "history");
			expect(text.includes("assunto confidencial")).toBe(screen === "alerts");
			expect(text.includes("Pasta pessoal")).toBe(screen === "agents");
			expect(text.includes("smtp.example.org")).toBe(
				["accounts", "approvals"].includes(screen),
			);
			expect(text.includes(firstAddress)).toBe(
				fields.includes("contas") || screen === "history",
			);
			if (screen === "consent" || screen === "agents") {
				expect(state.contas).toContainEqual({
					id: first,
					email: firstAddress,
					smtpEnabled: true,
				});
				expect(state.contas).toContainEqual({
					id: second,
					email: "outra@example.org",
					smtpEnabled: false,
				});
			}
			if (screen === "agents") {
				expect(state.agentes[0]).toMatchObject({
					id: primary,
					primeiroUsoEm: now,
					ultimoUsoEm: now,
				});
				expect(state.agentes[0]).not.toHaveProperty("autorizadoEm");
				expect(state.agentes[1]).not.toHaveProperty("ultimoUsoEm");
				expect(text).not.toContain(ownerId);
			}
			if (screen === "approvals") {
				expect(state.agentes).toEqual([{ id: primary, nome: "Assistente" }]);
				expect(state.contas).toEqual([
					{ id: first, email: firstAddress, smtp: "smtp.example.org" },
				]);
			}
		}
		const legacy = await (await post("estado", {})).json();
		expect(legacy.counts).toBeUndefined();
		expect(legacy.contas).toHaveLength(2);
		expect(legacy.agentes).toHaveLength(2);
		expect(legacy.fila[0].texto).toBe(draft);
		expect(legacy.historico).toHaveLength(1);
		expect(legacy.uso.limites).toBeDefined();
	} finally {
		await s.stop();
	}
}, 30000);

test("autorizações homônimas distinguem criação, chamadas reais e decisões do painel", async () => {
	const s = await fixture();
	try {
		const tenant = (await s.repo.tenant(s.admin))!.id;
		async function post(path: string, body: object) {
			const res = await fetch(new URL("/api/" + path, s.url), {
				method: "POST",
				headers: { authorization: "Bearer " + s.admin },
				body: JSON.stringify(body),
			});
			expect(res.status).toBe(200);
			return res.json();
		}
		const legacy = [
			crypto.randomUUID(),
			crypto.randomUUID(),
			crypto.randomUUID(),
		];
		await s.repo.change(tenant, (state) => {
			for (const id of legacy)
				state.agentes.push({
					id,
					nome: "ChatGPT",
					gerenciar: true,
					ler: false,
					contas: [],
					hash: token(),
				});
		});
		const first = "2026-01-01T12:00:00.000Z";
		const second = "2026-01-02T12:00:00.000Z";
		const third = "2026-01-03T12:00:00.000Z";
		const event = (
			agentId: string,
			quando: string,
			acao: string,
			origem?: "agente" | "painel",
			ok = true,
		) =>
			s.repo.log(tenant, {
				ownerId: tenant,
				agentId,
				agente: "ChatGPT",
				quando,
				acao,
				ok,
				origem,
			});
		// Simulate out-of-order inserts and a decision on an old pending proposal.
		await event(legacy[1], third, "mover_para_lixeira", "agente");
		await event(legacy[0], second, "contas");
		await event(legacy[1], first, "listar_pastas");
		await event(legacy[0], third, "recusado");
		await event(legacy[0], third, "mover_mensagens", "painel");
		await event(legacy[2], third, "contas", "agente", false);
		await event(legacy[2], third, "mover_mensagens");
		await event(legacy[2], third, "SMTP");
		const start = Date.now();
		const { chave } = await post("agente", {
			nome: "ChatGPT",
			gerenciar: true,
			contas: [],
			autorizadoEm: first,
			origemAutorizacao: "oauth",
			ultimoUsoEm: second,
		});
		const finish = Date.now();
		const { agentes } = await post("estado", { screen: "agents" });
		expect(agentes).toHaveLength(4);
		const [manual, recent, older, unknown] = agentes;
		expect(manual.origemAutorizacao).toBe("token");
		expect(Date.parse(manual.autorizadoEm)).toBeGreaterThanOrEqual(start);
		expect(Date.parse(manual.autorizadoEm)).toBeLessThanOrEqual(finish);
		expect(manual.ultimoUsoEm).toBeUndefined();
		expect(recent).toMatchObject({
			id: legacy[1],
			primeiroUsoEm: first,
			ultimoUsoEm: third,
		});
		expect(older).toMatchObject({
			id: legacy[0],
			primeiroUsoEm: second,
			ultimoUsoEm: second,
		});
		expect(unknown.id).toBe(legacy[2]);
		expect(unknown.ultimoUsoEm).toBeUndefined();
		for (const agent of [recent, older, unknown]) {
			expect(agent.autorizadoEm).toBeUndefined();
			expect(agent.origemAutorizacao).toBeUndefined();
		}
		expect(JSON.stringify(agentes)).not.toContain(chave);
		expect(JSON.stringify(agentes)).not.toMatch(/hash|ownerId|agentId/);
		const history = await post("estado", { screen: "history" });
		expect(JSON.stringify(history)).not.toMatch(/origem|agentId|ultimoUsoEm/);
		await post("remover", { id: older.id });
		const remaining = await post("estado", { screen: "agents" });
		expect(remaining.agentes).toEqual([manual, recent, unknown]);
		expect((await s.repo.agent(chave))?.agent.id).toBe(manual.id);
	} finally {
		await s.stop();
	}
}, 30000);
