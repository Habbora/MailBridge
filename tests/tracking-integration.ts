// Run against disposable loopback PostgreSQL and Redis instances, with
// PUBLIC_ORIGIN=https://panel.example.org and a shared MB_SMOKE_SECRET.
// bun --no-env-file --no-install tests/tracking-integration.ts PG_PORT REDIS_PORT
import assert from "node:assert/strict";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import Redis from "ioredis";
import { app } from "../apps/api/service";
import { repository } from "../packages/db";
import { hash, token } from "../packages/core/crypto";
import { publicOrigin } from "../packages/core/origin";
import { composeEmail } from "../packages/core/providers";
import type { DeliveryHeaders } from "../packages/core/models";

const origin = "https://panel.example.org";
assert.equal(publicOrigin, origin);
const password = process.env.MB_SMOKE_SECRET;
assert(password && /^[a-f0-9]{32}$/.test(password));
const [pgPort, redisPort] = process.argv.slice(2).map(Number);
for (const port of [pgPort, redisPort])
	assert(Number.isInteger(port) && port > 1024 && port <= 65535);
const host = "127.0.0.1";
const sql = postgres({
	host,
	port: pgPort,
	user: "postgres",
	database: "postgres",
	password,
	onnotice: () => {},
});
const redis = new Redis({
	host,
	port: redisPort,
	password,
	maxRetriesPerRequest: 1,
});
try {
	assert.equal(
		(await sql`SELECT to_regclass('public.tenants') AS existing`)[0].existing,
		null,
	);
	await redis.ping();
	const key = token(),
		admin = token(),
		other = token(),
		auth = token();
	const repo = repository(drizzle(sql), key);
	await repo.schema();
	await repo.schema();
	await repo.create("Test", admin);
	await repo.create("Other", other);
	const tenant = (await repo.tenant(admin))!.id;
	const box = {
		id: crypto.randomUUID(),
		email: "sender@example.org",
		host: "imap.example.org",
		smtp: "smtp.example.org",
	};
	const agent = {
		id: crypto.randomUUID(),
		nome: "Test",
		hash: hash(auth),
		ler: false,
		enviar: true,
		contas: [box.id],
	};
	await repo.change(tenant, (s) => {
		s.contas.push(box);
		s.agentes.push(agent);
	});
	const emitted: DeliveryHeaders[] = [];
	let openDuringSend = false;
	const { api } = app(
		repo,
		redis,
		key,
		async () => {
			throw Error("Unexpected IMAP");
		},
		async (c, draft, save, accepted) => {
			assert(save && accepted && draft.delivery);
			const headers = draft.delivery;
			emitted.push(headers);
			const raw = (await composeEmail(c.email, draft))
				.toString()
				.replace(/=\r?\n/g, "")
				.replaceAll("=3D", "=");
			assert(raw.includes("Message-ID: " + headers.messageId));
			assert.equal(
				raw.includes("Disposition-Notification-To: " + box.email),
				headers.trackOpens,
			);
			assert.equal(raw.includes("text/html"), headers.trackOpens);
			if (headers.trackOpens) {
				assert.match(headers.pixelToken!, /^[0-9a-f]{64}$/);
				assert(
					raw.includes(origin + "/api/open/" + headers.pixelToken + ".gif"),
				);
				assert(raw.includes("&lt;img src=x&gt; &amp; ok"));
			} else {
				assert(!headers.pixelToken && !raw.includes("/api/open/"));
			}
			await accepted(new Date().toISOString());
			if (openDuringSend) {
				const [pending] = await repo.agentSends(
					tenant,
					tenant,
					agent.id,
					box.id,
				);
				assert(pending.ok && !pending.sentCopy);
				await image(headers.pixelToken!);
			}
			return "saved";
		},
		true,
	);
	async function post(
		path: string,
		body: object,
		bearer = admin,
		expected = 200,
	) {
		const r = await api.handle(
			new Request(origin + path, {
				method: "POST",
				headers: {
					authorization: "Bearer " + bearer,
					"content-type": "application/json",
				},
				body: JSON.stringify(body),
			}),
		);
		assert.equal(r.status, expected, path);
		return r.json();
	}
	const toggle = (ativo: boolean, bearer = admin, expected = 200) =>
		post("/api/rastreamento", { conta: box.id, ativo }, bearer, expected);
	async function image(value: string, method = "GET", base = origin) {
		const r = await api.handle(
			new Request(base + "/api/open/" + value + ".gif", {
				method,
				headers: { origin: "https://mail.example.org" },
			}),
		);
		assert.equal(r.status, 200);
		assert.equal(r.headers.get("content-type"), "image/gif");
		assert.match(r.headers.get("cache-control")!, /no-store/);
		assert(!r.headers.has("set-cookie"));
		return Buffer.from(await r.arrayBuffer());
	}
	async function approved() {
		const id = crypto.randomUUID();
		await repo.change(tenant, (s) =>
			s.fila.push({
				id,
				agente: agent.id,
				conta: box.id,
				para: "dest@example.org",
				assunto: "Private subject",
				texto: "<img src=x> & ok",
			}),
		);
		const result = await post("/api/decidir", { id, aprovar: true });
		assert.equal(result.sentCopy, "saved");
		return { id, ...emitted.at(-1)! };
	}
	const opened = async () => {
		const result = await post(
			"/internal/agent",
			{ name: "listar_envios", args: { conta: box.id, status: "opened" } },
			auth,
		);
		assert(!result.isError);
		return JSON.parse(result.content[0].text).messages;
	};
	const untracked = await approved();
	assert.equal(untracked.trackOpens, false);
	await toggle(true, other, 400);
	await toggle(true);
	const first = await approved();
	const link = first.pixelToken!;
	assert.equal((await image(link, "HEAD")).length, 0);
	await image(link, "GET", "https://wrong.example.org");
	assert.deepEqual(await opened(), []);
	const unknown = await image(token());
	assert.equal(unknown.toString("ascii", 0, 6), "GIF89a");
	for (const body of await Promise.all([image(link), image(link)]))
		assert.deepEqual(body, unknown);
	const [found] = await opened();
	assert.equal(found.id, first.id);
	assert.equal(found.status, "accepted");
	assert.equal(found.openSignal, true);
	assert.equal(found.timeline.filter((e) => e.type === "opened").length, 1);
	const old = await approved();
	await toggle(false);
	await image(old.pixelToken!);
	assert.equal((await approved()).trackOpens, false);
	await toggle(true);
	await image(old.pixelToken!);
	await repo.change(tenant, (s, _, __, report) =>
		report(s.contas[0], [
			{
				messageId: old.messageId,
				address: "dest@example.org",
				at: new Date().toISOString(),
				type: "displayed",
			},
		]),
	);
	assert.deepEqual(
		(await opened()).map((m) => m.id),
		[first.id],
	);
	openDuringSend = true;
	const fresh = await approved();
	assert.deepEqual(
		(await opened()).map((m) => m.id),
		[fresh.id, first.id],
	);
	const history = await post("/api/estado", { screen: "history" });
	const stored = await sql`SELECT * FROM audit`;
	const responses = JSON.stringify([history, await opened(), stored]);
	for (const { pixelToken, messageId, envelopeId } of emitted)
		for (const secret of [pixelToken, messageId, envelopeId])
			if (secret) assert(!responses.includes(secret));
	assert(!JSON.stringify(stored).includes("Private subject"));
	assert.equal(stored.filter((r) => r.open_digest).length, 1);
	assert.equal(
		stored.find((r) => r.open_digest)!.open_digest,
		hash(fresh.pixelToken!),
	);
	console.log(
		"OK: SMTP simulado, MIME, aprovação, pixel, revogação, histórico e agente",
	);
} finally {
	redis.disconnect();
	await sql.end();
}
