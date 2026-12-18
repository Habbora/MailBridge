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
			accounts: ["contas", "modelos", "oauth"],
			agents: ["contas", "agentes"],
			consent: ["contas"],
			approvals: ["contas", "agentes", "fila"],
			history: ["historico"],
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
