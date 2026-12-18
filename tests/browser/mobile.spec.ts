import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

test.use({
	isMobile: true,
	hasTouch: true,
	viewport: { width: 320, height: 640 },
});

test("navegação por toque e atualização do plugin sem recarregar o painel", async ({
	page,
}) => {
	const server = spawn("bun", ["--no-env-file", "tests/frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
		const lines = createInterface({ input: server.stdout });
		const { url, admin } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		const email = "suporte.financeiro.regional.nordeste@empresa.example.com";
		const mailbox = await page.request.post(url + "api/conta", {
			headers: { Authorization: "Bearer " + admin },
			data: { email, host: "imap.example.com", senha: "teste" },
		});
		expect(mailbox.ok()).toBe(true);
		const button = (name: string) =>
			page.getByRole("button", { name, exact: true });
		const checkWidth = async () => {
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(page.viewportSize()!.width);
		};
		await page.clock.install();
		await page.goto(new URL("/app", url).href);
		await button("Usar token administrativo").tap();
		await page.getByLabel("Token administrativo").fill(admin);
		await button("Entrar").tap();
		await expect(
			page.getByRole("article").getByText(email, { exact: true }),
		).toBeVisible();
		await checkWidth();
		await button("Editar").tap();
		const dialog = page.getByRole("dialog", { name: "Editar conta" });
		await expect(dialog).toBeVisible();
		expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(
			true,
		);
		await dialog.getByRole("button", { name: "Fechar" }).tap();
		for (const name of [
			"Usuários",
			"Aprovações",
			"Atividade",
			"Uso e limites",
			"Avisos",
			"Agentes",
		]) {
			await button("Menu").tap();
			await checkWidth();
			await button(name).tap();
			await expect(
				page.getByRole("heading", { name, exact: true, level: 1 }),
			).toBeVisible();
			await expect(button("Menu")).toHaveAttribute("aria-expanded", "false");
			await checkWidth();
		}
		await page.getByText("Configurações avançadas de OAuth").tap();
		await checkWidth();
		const version = await (
			await page.request.get(url + "plugin-version.txt")
		).text();
		const download = page.getByRole("link", { name: /Baixar plugin/ });
		await expect(download).toHaveAttribute(
			"download",
			`mailbridge-plugin-v${version}.zip`,
		);
		await page.route("**/plugin-version.txt", (route) =>
			route.fulfill({ body: "99.0.1" }),
		);
		await page.clock.fastForward(61_000);
		await expect(download).toHaveAttribute(
			"download",
			"mailbridge-plugin-v99.0.1.zip",
		);
		await expect(download).toHaveAttribute(
			"href",
			"/mailbridge-plugin.zip?v=99.0.1",
		);
		await expect(page.getByText(/Nova versão do ZIP/)).toBeVisible();
		await expect(page.getByText("Escopo padrão")).toBeVisible();
	} finally {
		server.kill();
	}
});
