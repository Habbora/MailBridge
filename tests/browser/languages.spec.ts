import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

test.use({ locale: "en-AU" });

const views = [
	{
		lang: "en",
		width: 320,
		home: "Email for AI.",
		plan: "Free",
		signIn: "Sign in",
		login: "Email or username",
		password: "Password",
		mailboxes: "Mailboxes",
		agents: "Agents",
		full: "Full control",
		creation: "Folder creation",
		autoMove: "Move between folders without approval",
		autoTrash: "Move to trash without approval",
		automatic: "Allow automatic sending",
		trash: "Use virtual trash",
		account: "My account",
		current: "Current password",
		usage: "Usage and limits",
		subscription: "Individual subscription",
		docs: "/docs/en",
	},
	{
		lang: "es-ES",
		width: 390,
		home: "Tu correo y la IA.",
		plan: "Gratuito",
		signIn: "Iniciar sesión",
		login: "Correo o nombre de usuario",
		password: "Contraseña",
		mailboxes: "Buzones",
		agents: "Agentes",
		full: "Control total",
		creation: "Creación de carpetas",
		autoMove: "Mover entre carpetas sin aprobación",
		autoTrash: "Mover a la papelera sin aprobación",
		automatic: "Permitir el envío automático",
		trash: "Usar papelera virtual",
		account: "Mi cuenta",
		current: "Contraseña actual",
		usage: "Uso y límites",
		subscription: "Suscripción individual",
		docs: "/docs/es",
	},
	{
		lang: "pt-BR",
		width: 1280,
		home: "Seu e-mail na IA.",
		plan: "Gratuito",
		signIn: "Entrar",
		login: "E-mail ou usuário",
		password: "Senha",
		mailboxes: "Contas",
		agents: "Agentes",
		full: "Controle total",
		creation: "Criação de pastas",
		autoMove: "Mover entre pastas sem aprovação",
		autoTrash: "Mover para a lixeira sem aprovação",
		automatic: "Permitir envio automático",
		trash: "Usar lixeira virtual",
		account: "Minha conta",
		current: "Senha atual",
		usage: "Uso e limites",
		subscription: "Assinatura individual",
		docs: "/docs",
	},
] as const;

test("idioma do navegador e escolha persistida na página pública, login, painel e permissões", async ({
	page,
}) => {
	test.setTimeout(90000);
	const child = spawn("bun", ["--no-env-file", "tests/frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
		const lines = createInterface({ input: child.stdout });
		const { url } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		const email = "usuario.mailbridge@example.com",
			box = "financeiro@example.com",
			password = randomUUID();
		const post = async (path: string, data: object = {}) => {
			const result = await page.request.post(url + "api/" + path, {
				headers: { "X-MailBridge": "panel" },
				data,
			});
			expect(result.ok(), path).toBe(true);
		};
		await post("cadastro", { email, password });
		await post("conta", {
			email: box,
			host: "imap.example.com",
			smtp: "smtp.example.com",
			porta: 587,
			senha: "test-only",
		});
		await post("logout");
		const select = page.getByRole("combobox", { name: /^(Idioma|Language)$/ });
		const choose = async (lang: string) => {
			await select.selectOption(lang);
			await expect(page.locator("html")).toHaveAttribute("lang", lang);
		};
		const checkWidth = async (step: string) => {
			await expect
				.poll(() => page.evaluate(() => document.documentElement.scrollWidth), {
					message: step,
				})
				.toBeLessThanOrEqual(page.viewportSize()!.width);
		};
		const menu = page.getByRole("button", { name: /^(Menu|Menú)$/ });
		const button = (name: string) =>
			page.getByRole("button", { name, exact: true });
		const tab = async (name: string) => {
			if (page.viewportSize()!.width < 1024) await menu.click();
			await button(name).click();
		};
		for (const view of views) {
			await page.setViewportSize({ width: view.width, height: 844 });
			await page.goto(url);
			if (view.lang !== "en") await choose(view.lang);
			await expect(page.locator("html")).toHaveAttribute("lang", view.lang);
			await expect(select).toHaveValue(view.lang);
			await expect(page.getByRole("heading", { level: 1 })).toContainText(
				view.home,
			);
			await expect(
				page.getByRole("heading", { name: view.plan, exact: true }),
			).toBeVisible();
			await checkWidth(view.lang + " landing");
			await page.goto(url + "app");
			await expect(page.getByLabel(view.login, { exact: true })).toBeVisible();
			await expect(page.locator('form a[href^="/docs"]')).toHaveAttribute(
				"href",
				view.docs,
			);
			await checkWidth(view.lang + " login");
			await page.getByLabel(view.login, { exact: true }).fill(email);
			await page.getByLabel(view.password, { exact: true }).fill(password);
			await button(view.signIn).click();
			await expect(
				page.getByRole("heading", {
					level: 1,
					name: view.mailboxes,
					exact: true,
				}),
			).toBeVisible();
			await expect(
				page.getByRole("article").getByText(box, { exact: true }),
			).toBeVisible();
			await expect(page).toHaveURL(url + "app/accounts");
			await checkWidth(view.lang + " accounts");
			await tab(view.account);
			await expect(page).toHaveURL(url + "app/profile");
			await expect(
				page.getByLabel(view.current, { exact: true }),
			).toBeVisible();
			await expect(
				page.getByRole("heading", { name: email, exact: true }),
			).toBeVisible();
			await checkWidth(view.lang + " profile");
			await tab(view.usage);
			await expect(page).toHaveURL(url + "app/usage");
			await expect(
				page.getByRole("heading", { name: view.subscription, exact: true }),
			).toBeVisible();
			await checkWidth(view.lang + " billing");
			await tab(view.agents);
			await expect(page).toHaveURL(url + "app/agents");
			await page.getByRole("checkbox", { name: box, exact: true }).check();
			await page
				.getByRole("checkbox", { name: view.full, exact: true })
				.check();
			await expect(
				page.getByRole("combobox", { name: view.creation, exact: true }),
			).toHaveValue("aprovacao");
			for (const name of [view.automatic, view.trash])
				await expect(
					page.getByRole("checkbox", { name, exact: true }),
				).toBeChecked();
			for (const name of [view.autoMove, view.autoTrash]) {
				const permission = page.getByRole("checkbox", { name, exact: true });
				await expect(permission).toBeVisible();
				await expect(permission).not.toBeChecked();
			}
			await checkWidth(view.lang + " permissions");
			if (view.lang === "pt-BR") {
				await page.goBack();
				await expect(page).toHaveURL(url + "app/usage");
				await expect(
					page.getByRole("heading", { name: view.subscription, exact: true }),
				).toBeVisible();
				await page.goForward();
				await expect(page).toHaveURL(url + "app/agents");
				await expect(
					page.getByRole("checkbox", { name: box, exact: true }),
				).toBeVisible();
				await choose("es-ES");
				await expect(page).toHaveURL(url + "app/agents");
				await expect(
					page.getByRole("heading", { level: 1, name: "Agentes", exact: true }),
				).toBeVisible();
				await expect(
					page.getByRole("checkbox", { name: box, exact: true }),
				).toBeVisible();
			}
			await post("logout");
		}
		await page.goto(url + "app?conectar=1");
		await choose("en");
		await expect(
			page.getByLabel("Email or username", { exact: true }),
		).toBeVisible();
		expect(new URL(page.url()).searchParams.get("conectar")).toBe("1");
	} finally {
		child.kill();
	}
});
