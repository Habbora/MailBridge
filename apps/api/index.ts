import Redis from "ioredis";
import { connect } from "../../packages/db/connect";
import { app } from "./service";
import { authSecret } from "./auth-secret";
if (!process.env.REDIS_URL) throw Error("Configure REDIS_URL ou use o Compose");
const secret = authSecret(process.env);
if (secret) process.env.BETTER_AUTH_SECRET = secret;
const { db, key } = await connect();
const purgeExpiredAttachments = () =>
	db.attachments
		.sweep()
		.catch(() => console.error("Falha ao limpar anexos expirados."));
await purgeExpiredAttachments();
setInterval(purgeExpiredAttachments, 60_000).unref();
const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1 });
await redis.ping();
const { api, monitor, deliver } = app(db, redis, key);
api.listen({
	hostname: process.env.BIND ?? "127.0.0.1",
	port: Number(process.env.PORT || 8787),
	maxRequestBodySize: 16 * 1024 ** 2,
	idleTimeout: 90,
});
const tick = () => monitor().catch(() => console.error("Falha ao monitorar"));
setInterval(
	() => deliver().catch(() => console.error("Falha ao entregar avisos.")),
	15000,
);
setInterval(tick, 300000);
void tick();
console.log("MailBridge", process.env.PUBLIC_ORIGIN || "http://127.0.0.1:8787");
