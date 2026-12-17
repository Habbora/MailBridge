import Redis from "ioredis";
import { connect } from "../../packages/db/connect";
import { app } from "./service";
if (!process.env.REDIS_URL) throw Error("Configure REDIS_URL ou use o Compose");
const { db, key } = await connect();
const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1 });
await redis.ping();
const { api, monitor } = app(db, redis, key);
api.listen({
	hostname: process.env.BIND ?? "127.0.0.1",
	port: Number(process.env.PORT || 8787),
	maxRequestBodySize: 65536,
	idleTimeout: 90,
});
const tick = () => monitor().catch(() => console.error("Falha ao monitorar"));
setInterval(tick, 300000);
void tick();
console.log("MailBridge", process.env.PUBLIC_ORIGIN || "http://127.0.0.1:8787");
