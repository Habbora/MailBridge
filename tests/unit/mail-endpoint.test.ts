import { test, expect } from "bun:test";
import { isIP } from "node:net";
import { mailEndpoint } from "../../packages/core/mail-endpoint";
import { consultar } from "../../packages/core/mail";
import { enviar } from "../../packages/core/providers";

const server = "mail.example.com";
const resolve =
	(...answers: string[]) =>
	async () =>
		answers.map((address) => ({ address, family: isIP(address) }));

test("IMAP e SMTP recusam IP local antes de conectar", async () => {
	const account = { host: "127.0.0.1", smtp: "127.0.0.1" };
	await expect(consultar(account, "status", [])).rejects.toThrow(
		"não permitido",
	);
	await expect(enviar(account, {})).rejects.toThrow("não permitido");
});

test("valida IPv4 e IPv6 e fixa o endereço da consulta mantendo o nome TLS", async () => {
	const v4 = "8.8.8.8",
		v6 = "2606:4700:4700::1111";
	expect(await mailEndpoint(server, resolve(v6, v4))).toEqual({
		host: v4,
		servername: server,
	});
	expect(await mailEndpoint(server, resolve(v6))).toEqual({
		host: v6,
		servername: server,
	});
	for (const ip of [
		"0.0.0.0",
		"100.64.0.1",
		"127.0.0.1",
		"169.254.169.254",
		"198.18.1.2",
		"224.0.0.1",
		"255.255.255.255",
		"::",
		"::1",
		"fe80::1",
		"::ffff:7f00:1",
		"64:ff9b::7f00:1",
		"2002:7f00:1::1",
		"2001:db8::1",
		"ff02::1",
		"invalid",
	]) {
		await expect(mailEndpoint(server, resolve(v4, ip), server)).rejects.toThrow(
			"não permitido",
		);
	}
	await expect(mailEndpoint(server, resolve())).rejects.toThrow(
		"não permitido",
	);
});

test("rede privada exige nome exato autorizado no servidor", async () => {
	for (const ip of ["10.1.2.3", "172.31.0.2", "192.168.0.31", "fd00::1"]) {
		await expect(mailEndpoint(server, resolve(ip), "")).rejects.toThrow();
		await expect(
			mailEndpoint(server, resolve(ip), "*.example.com"),
		).rejects.toThrow();
		await expect(
			mailEndpoint("sub." + server, resolve(ip), server),
		).rejects.toThrow();
		expect(
			await mailEndpoint(
				server,
				resolve(ip),
				"another.example.com, MAIL.example.com",
			),
		).toEqual({
			host: ip,
			servername: server,
		});
	}
});
