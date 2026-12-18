import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { expect, test } from "@playwright/test";

test.use({
	isMobile: true,
	hasTouch: true,
	viewport: { width: 320, height: 640 },
});

test("no celular, registra uma falha antes de salvar a caixa e permite editar o usuário IMAP sem @", async ({
	page,
}) => {
	const server = spawn("bun", ["--no-env-file", "tests/frontend.ts"], {
		env: { ...process.env, TEST_IMAP_LOGIN: "1" },
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
		const lines = createInterface({ input: server.stdout });
		const ready = await lines[Symbol.asyncIterator]().next();
		if (ready.done)
			throw Error("O servidor de teste encerrou sem informar a URL.");
		const { url, admin } = JSON.parse(ready.value);
		const post = async (path: string, data: object) => {
			const result = await page.request.post(`${url}api/${path}`, {
				headers: { Authorization: `Bearer ${admin}`, "X-MailBridge": "panel" },
				data,
			});
			expect(result.ok(), path).toBe(true);
			return result.json();
		};
		const state = () => post("estado", { screen: "accounts" });
		const email = "suporte.financeiro.regional.nordeste@empresa.example.org";
		const password = "teste-tela-imap";
		const secrets = /secret-marker|teste-tela-imap/;
		const connect = page.locator("#conectar-conta");
		const history = page.getByRole("region", { name: "Histórico de conexões" });
		const attempts = history.getByRole("listitem");
		const add = async (host: string) => {
			await connect.getByLabel(/Servidor IMAP/).fill(host);
			await connect.getByLabel("E-mail", { exact: true }).fill(email);
			await connect
				.getByLabel("Usuário IMAP", { exact: true })
				.fill("operador");
			await connect.getByLabel("Senha IMAP ou de aplicativo").fill(password);
			const response = page.waitForResponse(`${url}api/conta`);
			await connect
				.getByRole("button", { name: "Testar IMAP e adicionar" })
				.tap();
			return response;
		};

		await post("token", {});
		await page.goto(`${url}app/accounts`);
		const failure = await add("imap.fail.example.org");
		expect(failure.status()).toBe(400);
		expect(await failure.json()).toMatchObject({ motivo: "autenticacao" });
		expect(await failure.text()).not.toMatch(secrets);
		await expect(connect.getByRole("alert")).toContainText(
			"O servidor recusou a autenticação.",
		);
		await expect(connect.getByRole("alert")).toBeInViewport();
		const denied = await state();
		expect(denied.contas).toHaveLength(0);
		expect(denied.conexoes[0]).toMatchObject({
			email,
			host: "imap.fail.example.org",
			ok: false,
			motivo: "autenticacao",
			usuarioPersonalizado: true,
		});
		expect(JSON.stringify(denied)).not.toMatch(secrets);
		await expect(attempts).toHaveCount(1);
		await page.reload();
		await expect(attempts.locator("time")).toHaveAttribute(
			"datetime",
			denied.conexoes[0].quando,
		);
		await expect(attempts).toContainText("Usuário personalizado");
		await expect(attempts).toContainText("O servidor recusou a autenticação.");
		await expect(attempts).toContainText(/usuário.*senha/i);
		await expect(attempts).toContainText("imap.fail.example.org");
		await expect(attempts).toContainText(email);
		await expect(history).not.toContainText(
			/secret-marker|teste-tela-imap|operador/,
		);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(320);

		expect((await add("imap.example.org")).ok()).toBe(true);
		const mailbox = page.getByRole("article").filter({ hasText: email });
		await mailbox.getByRole("button", { name: "Editar" }).tap();
		const edit = page.getByRole("dialog", { name: "Editar conta" });
		const username = edit.getByLabel("Usuário IMAP", { exact: true });
		await expect(username).toHaveValue("operador");
		await expect(edit.getByLabel("E-mail", { exact: true })).toHaveValue(email);
		await expect(edit.getByLabel(/Senha IMAP/)).toHaveValue("");
		await username.fill("DOMINIO\\operador");
		await edit.getByLabel(/Senha IMAP/).fill(password);
		let warning = "";
		page.once("dialog", async (dialog) => {
			warning = dialog.message();
			await dialog.accept();
		});
		await edit.getByRole("button", { name: "Testar IMAP e salvar" }).tap();
		await expect(edit).toBeHidden();
		expect(warning).toContain("usuário IMAP");
		const retest = page.waitForResponse(`${url}api/teste`);
		await mailbox.getByRole("button", { name: "Testar", exact: true }).tap();
		expect((await retest).ok()).toBe(true);
		const saved = await state();
		expect(saved.contas[0]).toMatchObject({
			email,
			usuario: "DOMINIO\\operador",
		});
		expect(saved.contas[0]).not.toHaveProperty("senha");
		expect(JSON.stringify(saved)).not.toMatch(secrets);
		expect(JSON.stringify(saved.conexoes)).not.toContain("operador");
		await history.getByLabel("Filtrar por resultado").selectOption("sucesso");
		await expect(attempts).toHaveCount(3);
		await expect(attempts).toContainText([
			"Teste manual",
			"Edição da caixa",
			"Conexão de nova caixa",
		]);
		await expect(attempts.first()).toContainText("Sucesso");
		await expect(attempts.first()).toContainText("INBOX · 3 mensagens");
		await history
			.getByLabel("Buscar no histórico")
			.fill("imap.fail.example.org");
		await expect(attempts).toHaveCount(0);
		await history.getByLabel("Filtrar por resultado").selectOption("falha");
		await expect(attempts).toHaveCount(1);
		await expect(attempts).toContainText("Falha");
	} finally {
		server.kill();
	}
});
