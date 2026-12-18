import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const privateNetworks = new BlockList();
privateNetworks.addSubnet("10.0.0.0", 8);
privateNetworks.addSubnet("172.16.0.0", 12);
privateNetworks.addSubnet("192.168.0.0", 16);
privateNetworks.addSubnet("fc00::", 7, "ipv6");

// IANA special-purpose networks, multicast and reserved addresses.
const excluded = new BlockList();
excluded.addSubnet("0.0.0.0", 8);
excluded.addSubnet("100.64.0.0", 10);
excluded.addSubnet("127.0.0.0", 8);
excluded.addSubnet("169.254.0.0", 16);
excluded.addSubnet("192.0.0.0", 24);
excluded.addSubnet("192.0.2.0", 24);
excluded.addSubnet("192.88.99.0", 24);
excluded.addSubnet("198.18.0.0", 15);
excluded.addSubnet("198.51.100.0", 24);
excluded.addSubnet("203.0.113.0", 24);
excluded.addSubnet("224.0.0.0", 3);
excluded.addSubnet("2001::", 23, "ipv6");
excluded.addSubnet("2001:db8::", 32, "ipv6");
excluded.addSubnet("2002::", 16, "ipv6");
excluded.addSubnet("3fff::", 20, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

function permitted(address: string, allowPrivate: boolean) {
	const ip = isIP(address);
	if (!ip || address.includes("%")) return false;
	const family = ip === 4 ? "ipv4" : "ipv6";
	if (excluded.check(address, family)) return false;
	if (privateNetworks.check(address, family)) return allowPrivate;
	return ip === 4 || globalV6.check(address, family);
}

// Pass a checked literal to the socket to avoid a second DNS lookup between
// validation and connection. Keep the original name for SNI and TLS validation.
export async function mailEndpoint(
	name: string,
	resolve = (host: string) => lookup(host, { all: true }),
	privateHosts = process.env.MAILBRIDGE_PRIVATE_MAIL_HOSTS ?? "",
) {
	if (!name) throw Error("Servidor ausente");
	const allowPrivate = privateHosts
		.split(",")
		.some((host) => host.trim().toLowerCase() === name.toLowerCase());
	const records = await resolve(name);
	if (
		!records.length ||
		!records.every((r) => permitted(r.address, allowPrivate))
	)
		throw Object.assign(Error("Destino de e-mail não permitido"), {
			code: "MAIL_DESTINATION_DENIED",
		});
	const selected = records.find((r) => r.family === 4) ?? records[0];
	return { host: selected.address, servername: isIP(name) ? undefined : name };
}
