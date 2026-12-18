import { test, expect, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { strFromU8, unzipSync } from "fflate";

async function checkChatGPTSetup(page: Page, url: string, zip: Buffer) {
	const setup = page.getByRole("region", { name: "ChatGPT na web" });
	await expect(
		setup.getByRole("link", { name: "Abrir plugins do ChatGPT" }),
	).toHaveAttribute("href", "https://chatgpt.com/plugins");
	const download = page.waitForEvent("download");
	await setup.getByRole("link", { name: "Baixar ícone" }).click();
	const icon = await download;
	expect(icon.suggestedFilename()).toBe("mailbridge.png");
	const png = await readFile(await icon.path());
	expect(png.length).toBeLessThanOrEqual(10000);
	expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
	expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([256, 256]);

	const files = unzipSync(zip);
	const manifest = JSON.parse(strFromU8(files["plugin.json"]));
	const server = JSON.parse(strFromU8(files["mcp.json"])).mcpServers.mailbridge;
	const auth = server.extensions["com.openai"].auth;
	expect(auth.client).toEqual({ mode: "dcr" });
	expect(auth.type).toBe("oauth");
	expect(auth.resource).toBe(server.url);
	expect(server.url).toBe("https://mailbridge.habbora.com.br/mcp");
	const meta = await (
		await page.request.get(url + ".well-known/oauth-authorization-server")
	).json();
	const copy = async (name: string, value: string) => {
		await setup.getByRole("button", { name, exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe(value);
	};
	await copy(
		"Copiar Nome",
		manifest.extensions["com.openai"].interface.displayName,
	);
	await copy("Copiar descrição", manifest.description);
	await copy("Copiar URL do MCP", url + "mcp");
	await expect(setup.getByText("Escopo padrão")).toBeHidden();
	await setup.getByText("Configurações avançadas de OAuth").click();
	for (const [label, endpoint, packaged] of [
		["URL de autorização", meta.authorization_endpoint, auth.authorizationUrl],
		["URL do token", meta.token_endpoint, auth.tokenUrl],
		[
			"URL de registro dinâmico",
			meta.registration_endpoint,
			auth.registrationUrl,
		],
	]) {
		expect(packaged).toBe(new URL(new URL(endpoint).pathname, server.url).href);
		await copy("Copiar " + label, endpoint);
	}
	expect(auth.baseScopes).toEqual(meta.scopes_supported);
	await copy("Copiar Escopo padrão", meta.scopes_supported[0]);
	await copy("Copiar Client ID do ChatGPT", "mailbridge-chatgpt");
	const size = page.viewportSize()!;
	await page.setViewportSize({ width: 390, height: 844 });
	expect(
		await page.evaluate(() => document.body.scrollWidth),
	).toBeLessThanOrEqual(390);
	await page.setViewportSize(size);
}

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
		await page.goto(new URL("/app", url).href);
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
			page.getByRole("article").getByText("caixa@example.com", { exact: true }),
		).toBeVisible();
		const search = page.getByLabel("Buscar contas");
		await search.fill("inexistente");
		await expect(page.getByText("Nenhuma conta encontrada.")).toBeVisible();
		await page.getByRole("button", { name: "Agentes", exact: true }).click();
		const version = await page.getByText(/^v\d+\.\d+\.\d+/).innerText();
		await page
			.context()
			.grantPermissions(["clipboard-read", "clipboard-write"]);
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
		await checkChatGPTSetup(page, url, await direct.body());
		await page.getByRole("button", { name: "Contas", exact: true }).click();
		await expect(search).toHaveValue("inexistente");
		await expect(page.getByText("Nenhuma conta encontrada.")).toBeVisible();
		await search.clear();
		await page.getByRole("button", { name: "Editar", exact: true }).click();
		const edit = page.getByRole("dialog", { name: "Editar conta" });
		await expect(edit.getByLabel(/Senha IMAP/)).toHaveValue("");
		await edit.getByLabel(/Porta SMTP/).selectOption("587");
		await edit.getByLabel(/Senha IMAP/).fill("teste");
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
			page.getByRole("article").getByText("caixa@example.com", { exact: true }),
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
		const menu = page.getByRole("button", { name: "Menu", exact: true });
		await menu.click();
		await page.getByRole("button", { name: "Uso e limites" }).click();
		await expect(page.getByText("Seu consumo")).toBeVisible();
		expect(
			await page.evaluate(() => document.body.scrollWidth),
		).toBeLessThanOrEqual(390);
		await menu.click();
		await page.getByText("Sair", { exact: true }).click();
		await expect(page.getByLabel("E-mail ou usuário")).toBeVisible();
		await page.getByText("Usar token administrativo").click();
		await page.getByLabel("Token administrativo").fill(admin);
		await page.getByText("Entrar", { exact: true }).click();
		await menu.click();
		await page.getByRole("button", { name: "Usuários" }).click();
		await expect(page).toHaveURL(url + "app/users");
		await page.getByLabel("E-mail do usuário").fill("operator@example.com");
		await page.getByLabel("Nova senha").fill("example-test-password");
		await page.getByText("Criar usuário").click();
		await expect(page.getByText("operator@example.com")).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Redefinir senha" }),
		).toHaveCount(0);
		await expect(page.getByText(/A recuperação de senha exige/)).toBeVisible();
		await expect(page.getByLabel("Nova senha")).toHaveCount(1);
		await page.route("**/api/auth/opcoes", (route) =>
			route.fulfill({
				json: { habilitado: true, smtp: true, local: false, provedores: [] },
			}),
		);
		await page.reload();
		await expect(
			page.getByRole("button", { name: "Enviar convite" }),
		).toBeVisible();
		await expect(page.getByLabel("Nova senha")).toHaveCount(0);
		await expect(
			page.getByText(/o titular deve usar “Esqueci minha senha”/),
		).toBeVisible();
		await page.unroute("**/api/auth/opcoes");
		await menu.click();
		await page.getByText("Sair", { exact: true }).click();
		// Local installations do not require a first-login change. Simulate
		// the public server's challenge, then continue with the local login.
		await page.route(
			"**/api/login",
			(route) => route.fulfill({ status: 428, json: { changePassword: true } }),
			{ times: 1 },
		);
		await page.getByLabel("E-mail ou usuário").fill("operator@example.com");
		await page
			.getByLabel("Senha", { exact: true })
			.fill("example-test-password");
		await page.getByText("Entrar", { exact: true }).click();
		await expect(
			page.getByRole("heading", { name: "Primeiro acesso" }),
		).toBeVisible();
		await expect(page.getByLabel("Senha inicial")).toHaveValue(
			"example-test-password",
		);
		await page.getByLabel("Nova senha").fill("example-test-password");
		await page.getByLabel("Confirmar senha").fill("example-test-password");
		await page.getByText("Salvar e entrar").click();
		await expect(
			page.getByText("A nova senha deve ser diferente da senha inicial."),
		).toBeVisible();
		await page.getByText("Voltar ao login").click();
		await page.getByLabel("E-mail ou usuário").fill("operator@example.com");
		await page
			.getByLabel("Senha", { exact: true })
			.fill("example-test-password");
		await page.getByText("Entrar", { exact: true }).click();
		await menu.click();
		await expect(
			page.getByRole("button", { name: "Minha conta" }),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Usuários" })).toHaveCount(0);
		const [cookie] = await page.context().cookies();
		expect(cookie.httpOnly).toBe(true);
		expect(cookie.sameSite).toBe("Strict");
		await page.reload();
		await menu.click();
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
