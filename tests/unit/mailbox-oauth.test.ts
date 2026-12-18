import { expect, spyOn, test } from "bun:test";
import { fixture } from "../fixture";
import { fluxo } from "../../packages/core/providers";
import { token } from "../../packages/core/crypto";

function configureGoogle() {
	const old = [process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET];
	process.env.GOOGLE_CLIENT_ID = "mailbox-test";
	process.env.GOOGLE_CLIENT_SECRET = "mailbox-test";
	return () => {
		for (const [i, key] of [
			"GOOGLE_CLIENT_ID",
			"GOOGLE_CLIENT_SECRET",
		].entries()) {
			if (old[i] === undefined) delete process.env[key];
			else process.env[key] = old[i];
		}
	};
}

test("OAuth de caixa expira state e recibo, rejeita duplicações e vincula espaço, titular e sessão", async () => {
	const restore = configureGoogle();
	let time = 0;
	const service = fluxo(() => time);
	const actor = { tenant: "tenant", ownerId: "member", sessionHash: token() };
	const issue = () => {
		const auth = new URL(service.iniciar("google", "owner@example.com", actor));
		return new URLSearchParams({
			state: auth.searchParams.get("state")!,
			code: "code",
		});
	};
	const external = spyOn(globalThis, "fetch").mockRejectedValue(
		Error("no external calls"),
	);
	try {
		const expired = issue();
		time += 600000;
		expect(() => service.receber(expired)).toThrow();
		const receipt = service.receber(issue());
		time += 120000;
		await expect(service.concluir(receipt, actor)).rejects.toThrow();
		for (const k of ["code", "state"]) {
			const params = issue();
			params.append(k, "other");
			expect(() => service.receber(params)).toThrow();
		}
		for (const k of ["tenant", "ownerId", "sessionHash"]) {
			const once = service.receber(issue());
			await expect(
				service.concluir(once, { ...actor, [k]: token() }),
			).rejects.toThrow();
			await expect(service.concluir(once, actor)).rejects.toThrow();
		}
		expect(external).not.toHaveBeenCalled();
	} finally {
		external.mockRestore();
		restore();
	}
});

test("retorno sem cookie só emite recibo. POST requer a mesma sessão ativa, identidade do Gmail e validação IMAP", async () => {
	const restore = configureGoogle();
	const mailbox = "primary@example.com";
	let profile = mailbox,
		statusChecks = 0,
		exchanges = 0;
	let onImap = async () => {};
	const s = await fixture(async (box, op) => {
		expect(box.access_token).toBe("google-access");
		expect(box.email).toBe(mailbox);
		expect(op).toBe("status");
		statusChecks++;
		await onImap();
		return { total: 1, uidValidity: "9", uidNext: 3 };
	}, true);
	const http = globalThis.fetch.bind(globalThis);
	const external = spyOn(globalThis, "fetch").mockImplementation((async (
		url,
		opts,
	) => {
		if (String(url) === "https://oauth2.googleapis.com/token") {
			exchanges++;
			expect(opts?.redirect).toBe("error");
			return Response.json({
				access_token: "google-access",
				refresh_token: "google-refresh",
			});
		}
		expect(String(url)).toBe(
			"https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress",
		);
		expect(opts?.redirect).toBe("error");
		expect(new Headers(opts?.headers).get("authorization")).toBe(
			"Bearer google-access",
		);
		return Response.json({ emailAddress: profile });
	}) as typeof fetch);
	const post = (path: string, cookie = "", body: unknown = {}, bearer = "") =>
		http(new URL("api/" + path, s.url), {
			method: "POST",
			headers: {
				"x-mailbridge": "panel",
				"content-type": "application/json",
				cookie,
				authorization: "Bearer " + bearer,
			},
			body: JSON.stringify(body),
			redirect: "manual",
		});
	const get = (path: string) =>
		http(new URL(path, s.url), { redirect: "manual" });
	const login = async (key: string) => {
		const response = await post("token", "", {}, key);
		expect(response.ok).toBe(true);
		return response.headers.getSetCookie()[0].split(";")[0];
	};
	const input = { provider: "google", email: mailbox };
	async function begin(cookie: string) {
		const response = await post("oauth", cookie, input);
		expect(response.status).toBe(200);
		const link = new URL((await response.json()).url);
		const params = new URLSearchParams({
			state: link.searchParams.get("state")!,
			code: "provider-code",
		});
		const callback = "/oauth/callback?" + params;
		const received = await get(callback);
		expect(received.status).toBe(303);
		expect(received.headers.get("location")).toBe("/api/oauth/mailbox-return");
		expect(received.headers.get("referrer-policy")).toBe("no-referrer");
		expect(received.headers.get("cache-control")).toContain("no-store");
		const receipt = received.headers.getSetCookie()[0];
		expect(receipt).toContain("Path=/api/oauth/finish;");
		expect(receipt).toContain("HttpOnly");
		expect(receipt).toContain("SameSite=Strict");
		expect(receipt).not.toContain("provider-code");
		expect((await get(callback)).status).toBe(400);
		return receipt.split(";")[0];
	}
	const finish = (session: string, receipt: string) =>
		post("oauth/finish", [session, receipt].filter(Boolean).join("; "));
	try {
		const panel = await login(s.admin);
		const sameActor = await login(s.admin);
		const other = await login(s.other);
		const tenant = (await s.repo.tenant(s.admin))!.id;
		const member = { email: "member@example.com", password: token() };
		await s.repo.users.create(
			tenant,
			member.email,
			await Bun.password.hash(member.password),
			"operator",
		);
		const memberId = (await s.repo.users.byEmail(member.email)).id;
		const loginMember = await post("login", "", member);
		expect(loginMember.ok).toBe(true);
		const memberSession = loginMember.headers.getSetCookie()[0].split(";")[0];
		const hostResponse = await get("/api/oauth/mailbox-return");
		const html = await hostResponse.text();
		expect(hostResponse.headers.get("content-security-policy")).toContain(
			"script-src 'nonce-",
		);
		expect(html).toContain("/api/oauth/finish");
		expect(html).not.toContain("provider-code");
		expect((await post("oauth", "", input)).status).toBe(401);
		expect(
			(
				await http(new URL("/api/oauth", s.url), {
					method: "POST",
					headers: { authorization: "Bearer " + s.admin },
					body: JSON.stringify(input),
				})
			).status,
		).toBe(403);
		for (const session of ["", sameActor, memberSession, other]) {
			const receipt = await begin(panel);
			expect((await finish(session, receipt)).ok).toBe(false);
			expect((await finish(panel, receipt)).ok).toBe(false);
		}
		const revoked = await begin(memberSession);
		await s.repo.users.update(tenant, memberId, { role: "admin" });
		expect((await finish(memberSession, revoked)).status).toBe(401);
		expect((await finish(panel, revoked)).ok).toBe(false);
		expect(exchanges).toBe(0);
		profile = "different@example.com";
		expect((await finish(panel, await begin(panel))).ok).toBe(false);
		expect(statusChecks).toBe(0);
		profile = mailbox;
		onImap = async () => {
			expect((await post("logout", panel)).status).toBe(200);
		};
		expect((await finish(panel, await begin(panel))).ok).toBe(false);
		expect(
			(await s.repo.read((await s.repo.tenant(s.admin))!.id)).contas,
		).toHaveLength(0);
		onImap = async () => {};
		const valid = await begin(sameActor);
		const confirmed = await finish(sameActor, valid);
		expect(confirmed.ok).toBe(true);
		expect(await confirmed.text()).not.toContain("google-");
		expect((await finish(sameActor, valid)).ok).toBe(false);
		expect(statusChecks).toBe(2);
		expect(exchanges).toBe(3);
		expect(
			(await s.repo.read((await s.repo.tenant(s.admin))!.id)).contas,
		).toHaveLength(1);
		expect(
			(await s.repo.read((await s.repo.tenant(s.other))!.id)).contas,
		).toHaveLength(0);
	} finally {
		external.mockRestore();
		restore();
		await s.stop();
	}
}, 30000);
