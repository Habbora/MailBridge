import { connect } from "../../packages/db/connect";
import { token } from "../../packages/core/crypto";
const name = process.argv[2]?.trim();
if (!name) throw Error("Informe o nome do espaço");
const { db, client } = await connect();
const admin = token();
await db.create(name, admin);
console.log(
	"Guarde o token privado deste administrador em local seguro. Ele só aparece uma vez.",
);
console.log(admin);
await client.end();
