import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { Sender } from "../../apps/api/context";
import { listSentEmails } from "../../apps/api/sent-emails";
import { hash, token } from "../../packages/core/crypto";
import type { Agent, SendHistory } from "../../packages/core/models";
import { protocolCatalog } from "../../packages/core/tools";
import { fixture } from "../fixture";

const box = {
	id: crypto.randomUUID(),
	email: "caixa@example.org",
	host: "imap.example.org",
	smtp: "smtp.example.org",
};
const grant = {
	ler: false,
	anexos: false,
	organizar: false,
	apagar: false,
	restaurar: false,
	lixeiraVirtual: true,
	rascunhos: false,
	enviar: true,
	autoEnviar: true,
};
const agent: Agent = {
	id: crypto.randomUUID(),
	nome: "Agente",
	hash: hash(token()),
	contas: [box.id],
	ler: false,
	pastas: { [box.id]: ["Projetos"] },
	permissoes: { [box.id]: grant },
};

test("list_sent_emails exige permissão de envio e valida os filtros públicos", () => {
	const tool = (enviar: boolean, autoEnviar: boolean) =>
		protocolCatalog({ ...grant, enviar, autoEnviar }).find(
			(item) => item.name === "list_sent_emails",
		);
	expect(tool(false, false)).toBeUndefined();
	expect(tool(true, false)?.readOnly).toBeTrue();
	expect(tool(true, true)?.readOnly).toBeTrue();
	const schema = z.strictObject(tool(true, true)!.shape);
	for (const input of [
		{ limit: 101 },
		{ limit: 0 },
		{ since: "2026-12-23T14:05" },
		{ before: "2026-02-29" },
		{ status: "read" },
		{ agentId: agent.id },
		{ replied: "false" },
	])
		expect(schema.safeParse({ account: box.id, ...input }).success).toBeFalse();
});

const stamp = (minute: number) =>
	new Date(Date.UTC(2026, 11, 1, 3, minute)).toISOString();
function record(index: number): SendHistory {
	return {
		id: crypto.randomUUID(),
		conta: box.email,
		agente: agent.nome,
		para: "cliente@example.org",
		assunto: "Orçamento",
		quando: stamp(index),
		ok: true,
		aprovado: false,
		resposta: false,
	};
}
const page = (
	rows: SendHistory[],
	args: Parameters<typeof listSentEmails>[3] = {},
) => listSentEmails(rows, box, [agent, agent, agent], args);

test("uma concessão reduzida não recupera envios diretos nem respostas sem pasta verificável", () => {
	const reduced = {
		...agent,
		permissoes: { [box.id]: { ...grant, autoEnviar: false } },
	};
	const approved = { ...record(0), aprovado: true };
	const rows = [
		approved,
		record(1),
		{ ...record(2), aprovado: true, resposta: true },
		{ ...record(3), aprovado: true, resposta: true, pasta: "INBOX" },
	];
	const result = listSentEmails(rows, box, [agent, reduced, agent], {});
	expect(result.messages.map((m) => m.id)).toEqual([approved.id]);
	expect(result.nextCursor).toBeNull();
});

test("o estado atual de entrega é independente dos sinais de abertura e resposta", () => {
	const rows: SendHistory[] = [
		{
			...record(0),
			trackOpens: true,
			sentCopy: "saved",
			sentCopyAt: stamp(1),
			events: [
				{ type: "replied", at: stamp(7) },
				{ type: "delivered", at: stamp(4) },
				{ type: "delayed", at: stamp(8) },
				{ type: "displayed", at: stamp(6) },
			],
		},
		{
			...record(1),
			events: [
				{ type: "delayed", at: stamp(3) },
				{ type: "failed", at: stamp(5) },
			],
		},
		{ ...record(2), events: [{ type: "delayed", at: stamp(4) }] },
		{
			...record(3),
			trackOpens: true,
			events: [{ type: "opened", at: stamp(5) }],
		},
		{ ...record(4), ok: false },
	];
	for (const [index, status] of [
		"delivered",
		"failed",
		"delayed",
		"accepted",
		"unconfirmed",
	].entries()) {
		expect(page(rows, { status }).messages.map((m) => m.id)).toEqual([
			rows[index].id,
		]);
	}
	const opened = page(rows, { status: "opened" }).messages;
	expect(opened.map((m) => m.id)).toEqual([rows[3].id, rows[0].id]);
	expect(page(rows, { status: "opened", replied: false }).messages).toEqual([
		opened[0],
	]);
	expect(page(rows, { status: "replied" }).messages).toEqual([opened[1]]);
	expect(opened[1]).toMatchObject({
		status: "delivered",
		smtp: "accepted",
		replied: true,
		openSignal: true,
		timeline: [
			{ type: "accepted", at: stamp(0) },
			{ type: "sent_copy_saved", at: stamp(1) },
			{ type: "delivered", at: stamp(4) },
			{ type: "displayed", at: stamp(6) },
			{ type: "replied", at: stamp(7) },
			{ type: "delayed", at: stamp(8) },
		],
	});
	expect(
		page(rows, {
			desde: "2026-12-01T00:00-03:00",
			antes: stamp(1),
			para: "Cliente@example.org",
		}).messages,
	).toEqual([opened[1]]);
	expect(page(rows, { antes: "2026-12-01" }).messages).toEqual([]);
});

test("a paginação percorre 500 envios sem repetir resultados e vincula o cursor aos filtros", () => {
	const rows = Array.from({ length: 500 }, (_, i) => record(i));
	const first = page(rows, { replied: false });
	expect(first.messages).toHaveLength(30);
	expect(() => page(rows, { cursor: first.nextCursor! })).toThrow("Cursor");
	const ids = first.messages.map((m) => m.id);
	const expected = rows.map((m) => m.id).reverse();
	rows.push(record(501));
	rows[470].events = [{ type: "replied", at: stamp(503) }];
	let cursor = first.nextCursor;
	while (cursor && ids.length < 500) {
		const next = page(rows, { cursor, limite: 100, replied: false });
		expect(next.messages.length).toBeGreaterThan(0);
		ids.push(...next.messages.map((m) => m.id));
		cursor = next.nextCursor;
	}
	expect(cursor).toBeNull();
	expect(ids).toEqual(expected);
});

test("MCP isola envios por autorização e caixa e revalida pastas durante a consulta", async () => {
	const sent: Parameters<Sender>[1][] = [];
	const s = await fixture(undefined, false, async (_, draft) => {
		sent.push(draft);
		return "saved";
	});
	const client = new Client({ name: "history", version: "1" });
	const peer = new Client({ name: "peer", version: "1" });
	try {
		const tenant = (await s.repo.tenant(s.admin))!.id;
		const key = token(),
			other = token();
		const second = {
			...box,
			id: crypto.randomUUID(),
			email: "outra@example.org",
		};
		await s.repo.change(tenant, (state) => {
			state.contas.push(
				{ ...box, trackOpens: true, openGeneration: crypto.randomUUID() },
				second,
			);
			state.agentes.push(
				{
					...agent,
					hash: hash(key),
					contas: [box.id, second.id],
					permissoes: {
						...agent.permissoes,
						[second.id]: { ...grant, enviar: false, autoEnviar: false },
					},
				},
				{ ...agent, id: crypto.randomUUID(), hash: hash(other) },
			);
		});
		const transport = (secret: string) =>
			new StreamableHTTPClientTransport(new URL("mcp", s.url), {
				requestInit: { headers: { Authorization: "Bearer " + secret } },
			});
		await client.connect(transport(key));
		await peer.connect(transport(other));
		const call = async (name: string, args: object, caller = client) => {
			const result = await caller.callTool({
				name,
				arguments: { account: box.id, ...args },
			});
			expect(result.isError).toBeFalsy();
			return JSON.parse((result.content as { text: string }[])[0].text);
		};
		const direct = await call("send_email", {
			to: "financeiro@example.org",
			subject: "Pagamento",
			text: "corpo reservado",
		});
		const proposal = await call("propose_reply", {
			folder: "Projetos",
			uidValidity: "1",
			uid: 2,
			text: "corpo reservado",
		});
		const list = "list_sent_emails";
		expect((await call(list, { id: proposal.id })).messages).toEqual([]);
		const approve = await fetch(new URL("api/decidir", s.url), {
			method: "POST",
			headers: { Authorization: "Bearer " + s.admin },
			body: JSON.stringify({ id: proposal.id, aprovar: true }),
		});
		expect(approve.ok).toBeTrue();
		await s.repo.change(tenant, (state, _, __, report) => {
			const notice = {
				address: sent[0].para,
				messageId: sent[0].delivery!.messageId,
				at: new Date().toISOString(),
			};
			report(state.contas.find((c) => c.id === box.id)!, [
				{ ...notice, type: "delivered" },
				{ ...notice, type: "displayed" },
				{ ...notice, type: "replied" },
			]);
		});
		const all = await call(list, {});
		expect(all.messages).toMatchObject([
			{
				id: proposal.id,
				mode: "approved",
				isReply: true,
				to: "autor@example.com",
			},
			{
				id: direct.id,
				mode: "direct",
				isReply: false,
				to: "financeiro@example.org",
				status: "delivered",
				trackOpens: true,
				openSignal: true,
				replied: true,
			},
		]);
		const filtered = await call(list, {
			id: direct.id,
			to: "Financeiro@example.org",
			status: "opened",
			replied: true,
		});
		expect(filtered.messages).toEqual([all.messages[1]]);
		expect(JSON.stringify(all)).not.toMatch(
			/corpo reservado|Projetos|ownerId|agentId|messageId|envelopeId|pixel|pasta/,
		);
		expect((await call(list, { id: direct.id }, peer)).messages).toEqual([]);
		expect(
			(await client.callTool({ name: list, arguments: { account: second.id } }))
				.isError,
		).toBeTrue();

		// The same grant loses access to the reply's source during this read.
		const original = s.repo.agentSends;
		s.repo.agentSends = async (...args) => {
			const rows = await original(...args);
			await s.repo.change(tenant, (state) => {
				state.agentes.find((a) => a.id === agent.id)!.pastas = {
					[box.id]: ["INBOX"],
				};
			});
			return rows;
		};
		expect((await call(list, {})).messages).toEqual([all.messages[1]]);
		s.repo.agentSends = original;
		expect((await call(list, { id: proposal.id })).messages).toEqual([]);
		expect(sent).toHaveLength(2);
		expect((await s.repo.platform.summary(tenant)).used).toEqual({
			envios: 2,
			consultas: 0,
			alteracoes: 0,
		});
	} finally {
		await client.close();
		await peer.close();
		await s.stop();
	}
}, 30000);
