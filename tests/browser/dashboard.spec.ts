import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
test("administrar contas, agente e permissões no navegador", async ({
	page,
}) => {
	const child = spawn("bun", ["tests/frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
		const lines = createInterface({ input: child.stdout });
		const { url, admin } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		await page.goto(url);
		await page.getByText("Usar token administrativo").click();
		await page.getByLabel("Token administrativo").fill(admin);
		await page.getByText("Entrar", { exact: true }).click();
		await page.getByLabel("E-mail", { exact: true }).fill("caixa@example.com");
		await page.getByLabel("Senha IMAP ou de aplicativo").fill("teste");
		await page.getByText("Testar IMAP e adicionar").click();
		await expect(
			page.getByText("caixa@example.com", { exact: true }),
		).toBeVisible();
		const search = page.getByLabel("Buscar contas");
		await search.fill("inexistente");
		await expect(page.getByText("Nenhuma conta encontrada.")).toBeVisible();
		await page.getByRole("button", { name: "Agentes", exact: true }).click();
		await page.getByRole("button", { name: "Contas", exact: true }).click();
		await expect(search).toHaveValue("inexistente");
		await expect(page.getByText("Nenhuma conta encontrada.")).toBeVisible();
		await search.clear();
		await expect(
			page.getByText("caixa@example.com", { exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Agentes", exact: true }).click();
		await page.getByLabel("Nome do agente").fill("Financeiro");
		await page.getByLabel("caixa@example.com").check();
		await page.getByText("Gerar token MCP").click();
		await expect(page.getByLabel("Token MCP", { exact: true })).toHaveValue(
			/^[a-f0-9]{64}$/,
		);
		await page.getByText("Fechar").click();
		await page.reload();
		await page.getByRole("button", { name: "Agentes", exact: true }).click();
		await expect(page.getByText("Financeiro")).toBeVisible();
		await page.setViewportSize({ width: 390, height: 844 });
		await page.getByRole("button", { name: "Uso e limites" }).click();
		await expect(page.getByText("Consumo do espaço")).toBeVisible();
		expect(
			await page.evaluate(() => document.body.scrollWidth),
		).toBeLessThanOrEqual(390);
		await page.getByText("Sair", { exact: true }).click();
		await expect(page.getByLabel("E-mail ou usuário")).toBeVisible();
		await page.getByText("Usar token administrativo").click();
		await page.getByLabel("Token administrativo").fill(admin);
		await page.getByText("Entrar", { exact: true }).click();
		await page.getByRole("button", { name: "Usuários" }).click();
		await page.getByLabel("E-mail do usuário").fill("operator@example.com");
		await page.getByLabel("Nova senha").fill("example-test-password");
		await page.getByText("Criar usuário").click();
		await expect(page.getByText("operator@example.com")).toBeVisible();
		await page.getByText("Sair", { exact: true }).click();
		await page.getByLabel("E-mail ou usuário").fill("operator@example.com");
		await page
			.getByLabel("Senha", { exact: true })
			.fill("example-test-password");
		await page.getByText("Entrar", { exact: true }).click();
		await expect(
			page.getByRole("button", { name: "Minha conta" }),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Usuários" })).toHaveCount(0);
		const [cookie] = await page.context().cookies();
		expect(cookie.httpOnly).toBe(true);
		expect(cookie.sameSite).toBe("Strict");
		await page.reload();
		await expect(
			page.getByRole("button", { name: "Minha conta" }),
		).toBeVisible();
		await page.getByText("Sair", { exact: true }).click();
		await expect(page.getByLabel("E-mail ou usuário")).toBeVisible();
		await page.reload();
		await expect(page.getByLabel("E-mail ou usuário")).toBeVisible();
	} finally {
		child.kill();
	}
});
