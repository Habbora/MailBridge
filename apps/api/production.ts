async function password(name: string) {
	const value = (await Bun.file("/run/" + name + "/password").text()).trim();
	if (!/^[a-f0-9]{64}$/.test(value)) throw Error("Credencial indisponível");
	return value;
}
process.env.DATABASE_URL =
	"postgres://habbora:" +
	(await password("pg-secret")) +
	"@postgres:5432/habbora";
process.env.REDIS_URL =
	"redis://:" + (await password("redis-secret")) + "@redis:6379";
await import("./index");
export {};
