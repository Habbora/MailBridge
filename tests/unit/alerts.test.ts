import { test, expect } from "bun:test";
import { fixture } from "../fixture";
import { lerCaixa } from "../../packages/core/mail";
test("INBOX somente leitura, filtros, lotes, rollback, UIDVALIDITY e isolamento", async () => {
	let fail = false;
	const flags = new Set<string>();
	const ranges: string[] = [];
	const fake = {
		mailbox: { exists: 10, readOnly: true, uidValidity: 1n, uidNext: 11 },
		async connect() {},
		async logout() {},
		async getMailboxLock(name, opts) {
			expect(name).toBe("INBOX");
			expect(opts).toEqual({ readOnly: true });
			return { release() {} };
		},
		async search({ uid }, options) {
			ranges.push(uid);
			expect(options.uid).toBe(true);
			const [lo, hi] = uid.split(":").map(Number);
			return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
				.filter((n) => n !== 14)
				.reverse();
		},
		async fetchAll(ids, fields, options) {
			if (fields.source || fields.bodyParts) flags.add("\\Seen");
			expect(fields).toEqual({ envelope: true, internalDate: true });
			expect(options.uid).toBe(true);
			const keys = ids.split(",").map(Number);
			expect(keys.length).toBeLessThanOrEqual(50);
			if (fail && keys[0] > 50) throw Error("falha temporária");
			return keys.map((uid) => ({
				uid,
				flags,
				internalDate: new Date(uid === 13 ? "2020-01-01" : "2026-01-02"),
				envelope: {
					from: [
						{ address: uid === 12 ? "outro@example.com" : "teste@example.com" },
					],
					subject: uid === 11 ? "Promoção" : "COBRANÇA fictícia",
				},
			}));
		},
	};
	const s = await fixture((_, op, args) => lerCaixa(fake, op, args));
	const post = async (path: string, data = {}, key = s.admin) => {
		const r = await fetch(new URL("/api/" + path, s.url), {
			method: "POST",
			headers: { authorization: "Bearer " + key },
			body: JSON.stringify(data),
		});
		expect(r.status).toBe(200);
		return r.json();
	};
	try {
		await post("conta", {
			host: "imap.example.com",
			email: "teste@example.com",
			senha: "teste",
		});
		const box = async () => (await post("estado")).contas[0];
		const conta = (await box()).id;
		await post("avisos/configurar", {
			conta,
			ativo: true,
			assuntos: ["cobranca", "vencimento"],
			remetentes: ["teste@example.com"],
			desde: "2026-01-01",
		});
		await s.monitor();
		expect(ranges).toEqual([]);
		expect((await box()).avisos.cursor.uid).toBe(10);
		fake.mailbox.uidNext = 265;
		fail = true;
		await s.monitor();
		expect((await box()).avisos.cursor.uid).toBe(10);
		expect((await post("avisos", { conta })).items).toEqual([]);
		fail = false;
		await s.monitor();
		await s.monitor();
		await s.monitor();
		expect(ranges).toEqual(["11:264", "11:264", "262:264"]);
		const all: any[] = [];
		let before;
		do {
			const page = await post("avisos", { conta, before });
			all.push(...page.items);
			before = page.more ? page.items.at(-1).seq : undefined;
		} while (before);
		expect(all.map((m) => m.uid)).toEqual(
			Array.from({ length: 250 }, (_, i) => 264 - i),
		);
		expect((await post("avisos", { conta }, s.other)).items).toEqual([]);
		expect(flags.has("\\Seen")).toBe(false);
		fake.mailbox.uidValidity = 2n;
		fake.mailbox.uidNext = 15;
		await s.monitor();
		expect((await box()).avisos.cursor).toEqual({ uidValidity: "2", uid: 14 });
		expect(ranges.length).toBe(3);
		fake.mailbox.uidNext = 16;
		await s.monitor();
		expect((await post("avisos", { conta })).items[0]).toMatchObject({
			uid: 15,
			uidValidity: "2",
			assunto: "COBRANÇA fictícia",
		});
		expect(flags.has("\\Seen")).toBe(false);
		await post("avisos/configurar", {
			conta,
			ativo: false,
			assuntos: [],
			remetentes: [],
		});
		await s.monitor();
		expect(ranges.length).toBe(4);
	} finally {
		await s.stop();
	}
}, 30000);
