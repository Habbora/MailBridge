import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

test("registrar chave de acesso, sair, autenticar e remover", async ({
	page,
}) => {
	const child = spawn("bun", ["tests/auth-frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
		const lines = createInterface({ input: child.stdout });
		const { url, email, password } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		const cdp = await page.context().newCDPSession(page);
		await cdp.send("WebAuthn.enable");
		await cdp.send("WebAuthn.addVirtualAuthenticator", {
			options: {
				protocol: "ctap2",
				transport: "internal",
				hasResidentKey: true,
				hasUserVerification: true,
				isUserVerified: true,
				automaticPresenceSimulation: true,
			},
		});
		const button = (name: string) =>
			page.getByRole("button", { name, exact: true });
		await page.goto(url + "/app?cadastro=1");
		await expect(page.getByRole("status")).toContainText("configurar o SMTP");
		await expect(page.locator('input[name="password"]')).toHaveCount(0);
		await page.goto(url + "/app?conectar=1");
		await page.getByLabel("E-mail ou usuário").fill(email);
		await page.getByLabel("Senha", { exact: true }).fill(password);
		await button("Entrar").click();
		await expect(
			page.getByRole("button", { name: "Agentes", exact: true }),
		).toHaveAttribute("aria-current", "page");
		await button("Minha conta").click();
		await page.getByLabel("Nome da chave").fill("Celular de teste");
		await button("Adicionar chave").click();
		await expect(
			page.getByText("Celular de teste", { exact: true }),
		).toBeVisible();
		await button("Sair").click();
		await button("Entrar com chave de acesso").click();
		await button("Minha conta").click();
		await expect(
			page.getByText("Celular de teste", { exact: true }),
		).toBeVisible();
		await page.setViewportSize({ width: 390, height: 844 });
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(390);
		page.once("dialog", (d) => d.accept());
		await button("Remover chave").click();
		await expect(button("Remover chave")).toHaveCount(0);
	} finally {
		child.kill();
	}
});
