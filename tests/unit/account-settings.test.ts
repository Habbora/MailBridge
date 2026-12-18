import { expect, test } from "bun:test";
import { fixture } from "../fixture";
import { savedTemplates } from "../../apps/api/account-settings";
test("remove apenas modelos de fábrica intactos dos espaços antigos", () => {
	const original = {
		id: "umbler",
		nome: "Umbler",
		host: "imap.umbler.com",
		smtp: "",
		porta: 587,
	};
	const edited = {
		id: "gmail",
		nome: "Gmail",
		host: "imap.gmail.com",
		smtp: "smtp.gmail.com",
		porta: 465,
	};
	const custom = { ...original, id: crypto.randomUUID() };
	expect(savedTemplates({ modelos: [original, edited, custom] })).toEqual([
		edited,
		custom,
	]);
});
test("modelos isolados, rotação de senha e nova autorização ao trocar a caixa", async () => {
	const s = await fixture(async (c) => {
		if (c.senha === "invalid") throw Error();
		return { total: 1, uidValidity: "1", uidNext: 2 };
	});
	const post = (path: string, body = {}, key = s.admin) =>
		fetch(new URL("/api/" + path, s.url), {
			method: "POST",
			headers: { authorization: "Bearer " + key },
			body: JSON.stringify(body),
		});
	const state = async (key = s.admin) => (await post("estado", {}, key)).json();
	try {
		expect((await state()).modelos).toEqual([]);
		const model = {
			nome: "Empresa",
			host: "imap.example.com",
			smtp: "smtp.example.com",
			porta: 465,
		};
		expect((await post("modelo", { ...model, senha: "ignored" })).ok).toBe(
			true,
		);
		const template = (await state()).modelos.at(-1);
		expect(template.senha).toBeUndefined();
		expect(
			(await state(s.other)).modelos.some((m) => m.id === template.id),
		).toBe(false);
		const account = { ...model, email: "a@example.com", senha: "original" };
		expect((await post("conta", account)).ok).toBe(true);
		const [box] = (await state()).contas;
		expect(box.senha).toBeUndefined();
		const { chave } = await (
			await post("agente", { nome: "agent", contas: [box.id], ler: true })
		).json();
		const { id } = box;
		expect(
			(await post("modelo", { ...template, host: "mail.example.com" })).ok,
		).toBe(true);
		expect((await post("modelo/remover", { id: template.id })).ok).toBe(true);
		expect((await state()).modelos).toEqual([]);
		expect((await state()).contas[0].host).toBe(account.host);
		expect((await post("conta/editar", { ...box, senha: "invalid" })).ok).toBe(
			false,
		);
		expect(
			(await post("conta/editar", { ...box, smtp: "other.example.com" })).ok,
		).toBe(false);
		expect((await post("conta/editar", box, s.other)).ok).toBe(false);
		const owner = await s.repo.tenant(s.admin);
		expect((await s.repo.read(owner.id)).contas[0].senha).toBe("original");
		for (const patch of [
			{ email: "b@example.com" },
			{ usuario: "outro" },
			{ host: "other.example.com" },
			{ smtp: "other.example.com" },
			{ porta: 587 },
		])
			expect(
				(await post("conta/editar", { ...box, ...patch, senha: "updated" }))
					.status,
			).toBe(409);
		expect(
			(
				await post("conta/editar", {
					...box,
					senha: "updated",
				})
			).ok,
		).toBe(true);
		const agent = await s.repo.agent(chave);
		const [edited] = await s.repo.authorizedMailboxes(
			owner.id,
			agent!.agent.id,
			id,
		);
		expect(edited).toMatchObject({
			id,
			email: account.email,
			senha: "updated",
		});
		expect((await post("remover", { id: agent!.agent.id })).ok).toBe(true);
		expect(
			(
				await post("conta/editar", {
					...box,
					email: "b@example.com",
					senha: "updated",
				})
			).ok,
		).toBe(true);
		expect(
			await s.repo.authorizedMailboxes(owner.id, agent!.agent.id, id),
		).toEqual([]);
		expect((await post("conta", account)).ok).toBe(true);
		expect((await post("conta/editar", { ...account, id })).ok).toBe(false);
	} finally {
		await s.stop();
	}
}, 20000);
