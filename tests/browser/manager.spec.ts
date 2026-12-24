import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

test.use({
	isMobile: true,
	hasTouch: true,
	viewport: { width: 320, height: 640 },
});

test("link de cadastro móvel mostra o destino e permite autorizar a caixa sem senha na URL", async ({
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
		const auth = await page.request.post(url + "api/token", {
			headers: { Authorization: "Bearer " + admin, "X-MailBridge": "panel" },
			data: {},
		});
		expect(auth.ok()).toBe(true);
		const codigo = "a".repeat(64);
		const agent = "Assistente";
		const provedor = {
			id: "provedor",
			nome: "Email da empresa",
			host: "imap.nordeste.operacoes.financeiro.empresa.example.com",
			smtp: "smtp.nordeste.operacoes.financeiro.empresa.example.com",
			porta: 587,
		};
		await page.route("**/api/gerenciador/previa", (route) =>
			route.fulfill({
				json: {
					agente: agent,
					provedor,
					expiraEm: new Date(Date.now() + 900000).toISOString(),
				},
			}),
		);
		let submitted: any;
		await page.route("**/api/gerenciador/conectar", (route) => {
			submitted = route.request().postDataJSON();
			return route.fulfill({ json: { estado: "conectado" } });
		});
		const visited: string[] = [];
		page.on("request", (request) => visited.push(request.url()));
		await page.goto(url + "app/conectar#" + codigo);
		await expect(page.getByText(provedor.host, { exact: false })).toBeVisible();
		await expect(page.getByText(provedor.smtp, { exact: false })).toBeVisible();
		const confirm = page.getByLabel("Reconheço e autorizo");
		const share = page.getByLabel("Permitir que o agente");
		await expect(confirm).not.toBeChecked();
		await expect(share).not.toBeChecked();
		await confirm.check();
		await page.getByLabel("E-mail da caixa").fill("teste@example.com");
		await page
			.getByLabel("Usuário IMAP", { exact: true })
			.fill("usuario-curto");
		await page.getByLabel("Senha IMAP").fill("senha-de-teste");
		await share.check();
		await page.getByLabel("Controle total").check();
		await expect(page.getByLabel("Usar lixeira virtual")).toBeChecked();
		await expect(page.getByLabel("Permitir envio automático")).toBeChecked();
		const autoMove = page.getByLabel("Mover entre pastas sem aprovação");
		const autoTrash = page.getByLabel("Mover para a lixeira sem aprovação");
		const creation = page.getByLabel("Criação de pastas");
		await expect(creation).toHaveValue("aprovacao");
		await creation.selectOption("automatica");
		await expect(autoMove).not.toBeChecked();
		await expect(autoTrash).not.toBeChecked();
		await autoMove.check();
		await autoTrash.check();
		await page.getByLabel("Criar pastas e mover mensagens").uncheck();
		await expect(autoMove).toHaveCount(0);
		await expect(creation).toHaveCount(0);
		await page.getByLabel("Controle total").check();
		await expect(creation).toHaveValue("aprovacao");
		await creation.selectOption("automatica");
		const allowCreate = page.getByLabel("Autorizo o agente a criar pastas");
		await expect(allowCreate).not.toBeChecked();
		await expect(autoMove).not.toBeChecked();
		await expect(autoTrash).toBeChecked();
		await autoMove.check();
		await page.getByLabel("Autorizo o envio de e-mails").check();
		const allowMove = page.getByLabel(
			"Autorizo o agente a mover mensagens entre pastas",
		);
		const allowTrash = page.getByLabel(
			"Autorizo o agente a mover mensagens para a lixeira",
		);
		await expect(allowMove).not.toBeChecked();
		await expect(allowTrash).not.toBeChecked();
		const connect = page.getByRole("button", { name: "Testar e conectar" });
		await connect.tap();
		await expect(allowCreate).toHaveJSProperty("required", true);
		expect(submitted).toBeUndefined();
		await allowCreate.check();
		await connect.tap();
		await expect(allowMove).toHaveJSProperty("required", true);
		await allowMove.check();
		await connect.tap();
		await expect(allowTrash).toHaveJSProperty("required", true);
		expect(submitted).toBeUndefined();
		await allowTrash.check();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(320);
		await connect.tap();
		await expect(
			page.getByRole("heading", { name: "Caixa conectada" }),
		).toBeVisible();
		await expect(page).toHaveURL(url + "app/conectar");
		expect(submitted).toMatchObject({
			codigo,
			confirmar: true,
			email: "teste@example.com",
			usuario: "usuario-curto",
			senha: "senha-de-teste",
			permissoes: {
				ler: true,
				criarPastas: "automatica",
				autoMover: true,
				autoApagar: true,
				autoEnviar: true,
				lixeiraVirtual: true,
			},
			pastas: ["INBOX"],
		});
		expect(submitted.host).toBeUndefined();
		expect(visited.join(" ")).not.toContain("usuario-curto");
		expect(visited.join(" ")).not.toContain("senha-de-teste");
		expect(visited.join(" ")).not.toContain(codigo);
	} finally {
		server.kill();
	}
});
