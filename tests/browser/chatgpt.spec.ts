import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
test("Conectar ChatGPT pelo navegador sem copiar token MCP", async ({
	page,
}) => {
	const child = spawn("bun", ["--no-env-file", "tests/frontend.ts"], {
		env: { ...process.env, TEST_FOLDERS: "1" },
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
		await page.setViewportSize({ width: 320, height: 600 });
		const lines = createInterface({ input: child.stdout });
		const { url, admin } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		await page.request.post(url + "api/conta", {
			headers: { Authorization: "Bearer " + admin },
			data: {
				email: "teste@example.com",
				host: "imap.example.com",
				senha: "teste",
			},
		});
		const redirect_uri =
			"https://chatgpt.com/connector_platform_oauth_redirect";
		await page.route("https://chatgpt.com/**", (route) =>
			route.fulfill({ body: "OK" }),
		);
		await page.goto(
			url +
				"api/oauth/authorize?" +
				new URLSearchParams({
					client_id: "mailbridge-chatgpt",
					redirect_uri,
					response_type: "code",
					state: "abc",
					code_challenge_method: "S256",
					code_challenge: "a".repeat(43),
				}),
		);
		await page.getByText("Usar token administrativo").click();
		await page.getByLabel("Token administrativo").fill(admin);
		await page.getByText("Entrar", { exact: true }).click();
		await expect(page.getByLabel("Ler corpo das mensagens")).toHaveCount(0);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(320);
		await page.getByLabel("teste@example.com").check();
		await expect(page.getByLabel("Ler corpo das mensagens")).not.toBeChecked();
		await page.getByLabel("Apagar (mover para a lixeira)").check();
		await expect(page.getByLabel("Usar lixeira virtual")).toBeChecked();
		await page.getByLabel("Usar lixeira virtual").uncheck();
		await page.getByText("Pastas de teste@example.com").click();
		const paths = ["INBOX", "Arquivo", "Privado", "Drafts", "Trash"];
		const all = page.getByRole("checkbox", {
			name: "Selecionar todas as pastas",
			exact: true,
		});
		await expect(page.getByLabel("INBOX")).toBeChecked();
		await expect(page.getByLabel("Privado")).not.toBeChecked();
		await expect(all).toBeChecked({ indeterminate: true });
		await all.check();
		for (const path of paths)
			await expect(page.getByLabel(path, { exact: true })).toBeChecked();
		await all.uncheck();
		for (const path of paths)
			await expect(page.getByLabel(path, { exact: true })).not.toBeChecked();
		await expect(all).toHaveJSProperty("indeterminate", false);
		await all.check();
		await expect(page.getByLabel("Ler corpo das mensagens")).not.toBeChecked();
		await page.getByLabel("Criar pastas e mover mensagens").check();
		await page.getByLabel("Salvar rascunhos sem enviar").check();
		const draftFolder = page.getByRole("combobox", { name: /Rascunhos/i });
		const trashFolder = page.getByRole("combobox", { name: /Lixeira/i });
		await expect(draftFolder).toHaveValue("");
		await expect(trashFolder).toHaveValue("");
		await draftFolder.selectOption("Drafts");
		await trashFolder.selectOption("Trash");
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(320);
		await expect(
			page.getByLabel("Propor envios e respostas"),
		).not.toBeChecked();
		const request = page.waitForRequest(url + "api/oauth/consent");
		await page.getByText("Autorizar ChatGPT").click();
		const data = (await request).postDataJSON();
		expect(data.pastas).toEqual({
			[data.contas[0]]: paths,
		});
		expect(data.especiais).toEqual({
			[data.contas[0]]: { rascunhos: "Drafts", lixeira: "Trash" },
		});
		expect(data.permissoes[data.contas[0]].organizar).toBe(true);
		expect(data.permissoes[data.contas[0]].enviar).toBe(false);
		await page.waitForURL(redirect_uri + "?**", { timeout: 6000 });
		expect(new URL(page.url()).searchParams.get("code")).toBeTruthy();
	} finally {
		child.kill();
	}
});
