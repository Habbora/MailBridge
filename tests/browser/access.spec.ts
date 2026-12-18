import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { createInterface } from "node:readline";

test("o build separa os arquivos do painel por sessão, perfil e rota", async ({
	page,
}) => {
	const files = (await readdir("apps/web/dist", { recursive: true })).map(
		(file) => "/" + file.replaceAll("\\", "/"),
	);
	expect(files.filter((file) => file.endsWith(".map"))).toEqual([]);
	const scripts = files.filter((file) =>
		/^\/(private|admin|super)\/.*\.js$/.test(file),
	);
	function chunk(prefix: string) {
		const found = scripts.filter((file) => file.startsWith(prefix + "-"));
		expect(found, prefix).toHaveLength(1);
		return found[0];
	}
	const accounts = chunk("/private/Accounts");
	const agents = chunk("/private/Agents");
	const users = chunk("/admin/AdminUsers");
	const platform = chunk("/super/SuperAdmin");
	const server = spawn("bun", ["--no-env-file", "tests/frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
		const lines = createInterface({ input: server.stdout });
		const { url, admin } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		const address = (path: string) => new URL(path, url).href;
		const visit = (path: string) =>
			page.request.get(address(path), { maxRedirects: 0 });
		const checkPrivate = async (path: string, status: number) => {
			const response = await visit(path);
			expect(response.status(), path).toBe(status);
			expect(response.headers()["cache-control"], path).toContain("no-store");
			if (status !== 200) expect(await response.text(), path).toBe("");
		};
		const logIn = async () => {
			await page
				.getByRole("button", { name: "Usar token administrativo" })
				.click();
			await page.getByLabel("Token administrativo").fill(admin);
			await page.getByRole("button", { name: "Entrar", exact: true }).click();
		};
		const calls: string[] = [];
		page.on("request", (request) => calls.push(request.url()));
		const loaded = () =>
			calls
				.map((call) => new URL(call).pathname)
				.filter((path) => path.endsWith(".js"));
		for (const file of ["/login.html", "/panel.html"]) {
			const response = await visit(file);
			expect(response.status()).toBeGreaterThanOrEqual(400);
			expect(response.headers()["content-type"]).not.toContain("text/html");
		}
		for (const file of scripts) await checkPrivate(file, 401);
		await page.goto(address("/app/accounts"));
		await expect(page).toHaveURL(address("/app?next=accounts"));
		await expect(page.getByLabel("E-mail ou usuário")).toBeVisible();
		expect(loaded().length).toBeGreaterThan(0);
		expect(loaded().filter((path) => !path.startsWith("/assets/"))).toEqual([]);
		expect(calls.some((call) => call.endsWith(".map"))).toBe(false);

		await logIn();
		await expect(page).toHaveURL(address("/app/accounts"));
		await expect(
			page.getByRole("heading", { name: "Caixas de entrada" }),
		).toBeVisible();
		expect(loaded()).toContain(accounts);
		expect(
			loaded().filter((path) =>
				/^\/(admin|super)\/|^\/private\/(Agents|Approvals|Alerts|Usage|Users|Platform|History|Manager)-/.test(
					path,
				),
			),
		).toEqual([]);
		await page.getByRole("button", { name: "Agentes", exact: true }).click();
		await expect(page).toHaveURL(address("/app/agents"));
		await expect(
			page.getByRole("region", { name: "ChatGPT na web" }),
		).toBeVisible();
		expect(loaded()).toContain(agents);
		await page.getByRole("button", { name: "Usuários", exact: true }).click();
		await expect(page).toHaveURL(address("/app/users"));
		await expect(
			page.getByRole("heading", { name: "Novo usuário" }),
		).toBeVisible();
		expect(loaded()).toContain(users);
		expect(loaded()).not.toContain(platform);
		for (const path of ["/app/users", accounts, agents, users])
			await checkPrivate(path, 200);
		for (const path of ["/app/platform", platform])
			await checkPrivate(path, 403);
		await page.getByRole("button", { name: "Sair", exact: true }).click();
		await expect(page.getByLabel("E-mail ou usuário")).toBeVisible();
		expect((await visit("/app/users")).status()).toBe(302);
		for (const path of [users, accounts, agents]) {
			// Browser fetch uses the normal HTTP cache, unlike APIRequestContext.
			expect(
				await page.evaluate(async (file) => (await fetch(file)).status, path),
			).toBe(401);
		}

		const ticket = "b".repeat(64);
		await page.goto(address("/app/conectar#" + ticket));
		await expect(page).toHaveURL(address("/app?next=conectar#" + ticket));
		const language = page.getByRole("combobox", {
			name: /^(Idioma|Language)$/,
		});
		for (const lang of ["en", "pt-BR"]) {
			await language.selectOption(lang);
			await expect(page.locator("html")).toHaveAttribute("lang", lang);
			await expect(page).toHaveURL(address("/app?next=conectar#" + ticket));
		}
		const preview = page.waitForRequest(address("/api/gerenciador/previa"));
		await logIn();
		expect((await preview).postDataJSON()).toEqual({ codigo: ticket });
		expect(calls.every((call) => !call.includes(ticket))).toBe(true);
		await page.route("https://other.example.invalid/**", (request) =>
			request.abort(),
		);
		await page.goto(
			address(
				"/app?next=" + encodeURIComponent("https://other.example.invalid/"),
			),
			{ waitUntil: "commit" },
		);
		await expect(page).toHaveURL(address("/app/accounts"));
		expect(
			calls.every((call) => new URL(call).origin === new URL(url).origin),
		).toBe(true);
	} finally {
		server.kill();
	}
});
