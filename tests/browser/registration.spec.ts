import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

test("cadastro pelo login, aviso de conexão e novo acesso ao espaço pessoal", async ({
	page,
}) => {
	const child = spawn("bun", ["tests/frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
		const lines = createInterface({ input: child.stdout });
		const { url } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		const email = "novo@example.com";
		const password = "apenas-para-o-teste";
		const button = (name: string) =>
			page.getByRole("button", { name, exact: true });
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(new URL("/app", url).href);
		await button("Criar conta").click();
		await expect(
			page.getByRole("heading", { name: "Criar conta" }),
		).toBeVisible();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(390);
		await button("Voltar ao login").click();
		await button("Criar conta").click();
		await page.getByLabel("E-mail", { exact: true }).fill(email);
		await page.getByLabel("Senha do MailBridge").fill(password);
		await page.getByLabel("Confirmar senha").fill("diferente-da-senha");
		await button("Criar conta").click();
		await expect(page.getByRole("alert")).toContainText(
			"As senhas não coincidem",
		);
		await page.getByLabel("Confirmar senha").fill(password);
		await button("Criar conta").click();
		await button("Menu").click();
		await expect(button("Minha conta")).toBeVisible();
		await expect(button("Usuários")).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(button("Menu")).toHaveAttribute("aria-expanded", "false");
		await expect(
			page.getByText("Conecte a primeira caixa de e-mail."),
		).toBeVisible();
		async function connect(address: string, smtp: string) {
			await page.getByLabel(/Servidor IMAP/).fill("imap.example.com");
			await page.getByLabel(/Servidor SMTP/).fill(smtp);
			await page.getByLabel("E-mail", { exact: true }).fill(address);
			await page
				.getByLabel("Senha IMAP ou de aplicativo")
				.fill("password-test");
			await button("Testar IMAP e adicionar").click();
		}
		await page.getByRole("link", { name: "Nova caixa" }).click();
		await expect(page.getByLabel(/Servidor IMAP/)).toBeInViewport();
		await connect("caixa@example.com", "smtp.example.com");
		await expect(page.getByRole("status")).toContainText(
			"Enviamos um aviso de segurança",
		);
		await connect("leitura@example.com", "");
		await expect(page.getByRole("status")).toContainText(
			"não há servidor SMTP",
		);
		await expect(
			page
				.getByRole("article")
				.getByText("leitura@example.com", { exact: true }),
		).toBeVisible();
		await button("Menu").click();
		await button("Sair").click();
		await page.getByLabel("E-mail ou usuário").fill(email);
		await page.getByLabel("Senha", { exact: true }).fill(password);
		await button("Entrar").click();
		await expect(
			page.getByRole("article").getByText("caixa@example.com", { exact: true }),
		).toBeVisible();
		await button("Menu").click();
		await button("Atividade").click();
		await expect(
			page.getByText("Aviso de conexão", { exact: true }),
		).toHaveCount(1);
	} finally {
		child.kill();
	}
});
