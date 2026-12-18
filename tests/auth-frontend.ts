import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Redis from "ioredis-mock";
import { repository } from "../packages/db";
import { token } from "../packages/core/crypto";
import { app } from "../apps/api/service";

const key = token();
const repo = repository(drizzle(new PGlite()) as any, key);
await repo.schema();
const email = "passkey-test@example.com",
	password = token();
const user = await repo.users.register(
	email,
	await Bun.password.hash(password),
);
await repo.auth.prepare(user!, true);
let handle: (request: Request) => Response | Promise<Response> = () =>
	new Response("", { status: 503 });
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch: (request) => handle(request),
});
const url = "http://localhost:" + server.port;
process.env.BETTER_AUTH_SECRET = token();
process.env.BETTER_AUTH_URL = url;
const { api } = app(repo, new Redis() as any, key);
handle = (req) => api.fetch(req);
console.log(JSON.stringify({ url, email, password }));
