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
		const provider = page.getByRole("combobox", {
			name: "Provedor",
			exact: true,
		});
		await expect(provider.getByRole("option")).toHaveCount(1);
		await expect(page.getByLabel(/Servidor IMAP/)).toHaveValue("");
		await page.getByRole("button", { name: "Provedores", exact: true }).click();
		const models = page.getByRole("dialog", { name: "Modelos de provedor" });
		await models.getByLabel("Nome do provedor").fill("Empresa");
		await models.getByLabel(/Servidor IMAP/).fill("imap.example.com");
		await models.getByLabel(/Servidor SMTP/).fill("smtp.example.com");
		await models.getByLabel(/Porta SMTP/).selectOption("465");
		await models.getByText("Adicionar provedor").click();
		await expect(models.getByText("Empresa", { exact: true })).toBeVisible();
		await models.getByText("Fechar").click();
		await expect(provider).toHaveValue("");
		await provider.selectOption({ label: "Empresa" });
		await expect(page.getByLabel(/Servidor SMTP/)).toHaveValue(
			"smtp.example.com",
		);
		await expect(page.getByLabel(/Porta SMTP/)).toHaveValue("465");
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
		const version = await page.getByText(/^v\d+\.\d+\.\d+/).innerText();
		await page
			.context()
			.grantPermissions(["clipboard-read", "clipboard-write"]);
		await page.getByRole("button", { name: "Copiar URL do MCP" }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe(url + "mcp");
		await page.getByText(/MCP personalizado · Codex/).click();
		await page.getByRole("button", { name: "Copiar JSON MCP" }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toContain('"url": "' + url + 'mcp"');
		const download = page.waitForEvent("download");
		await page
			.getByRole("link", { name: `Baixar plugin ${version} (ZIP)` })
			.click();
		expect((await download).suggestedFilename()).toBe(
			`mailbridge-plugin-${version}.zip`,
		);
		const direct = await page.request.get(url + "mailbridge-plugin.zip");
		expect(direct.headers()["content-disposition"]).toContain(
			`mailbridge-plugin-${version}.zip`,
		);
		await page.getByRole("button", { name: "Contas", exact: true }).click();
		await expect(search).toHaveValue("inexistente");
		await expect(page.getByText("Nenhuma conta encontrada.")).toBeVisible();
		await search.clear();
		await page.getByRole("button", { name: "Editar", exact: true }).click();
		const edit = page.getByRole("dialog", { name: "Editar conta" });
		await expect(edit.getByLabel(/Senha IMAP/)).toHaveValue("");
		await edit.getByLabel(/Porta SMTP/).selectOption("587");
		await edit.getByText("Testar IMAP e salvar").click();
		await expect(edit).toBeHidden();
		await expect(page.getByText(/SMTP smtp.example.com:587/)).toBeVisible();
		await page.getByRole("button", { name: "Avisos", exact: true }).click();
		await page.getByLabel("Ativar avisos desta caixa").check();
		await page.getByLabel("Palavras no assunto").fill("cobrança, vencimento");
		await page.getByText("Salvar filtros").click();
		await expect(
			page.getByText("Aguardando a primeira verificação", { exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Contas", exact: true }).click();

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
