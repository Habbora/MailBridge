import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "@playwright/test";

test("aprovação sem confirmação da cópia aparece no histórico pesquisável", async ({
	page,
}) => {
	const server = spawn("bun", ["--no-env-file", "tests/frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
		env: { ...process.env, PUBLIC_ORIGIN: "" },
	});
	const client = new Client({ name: "history", version: "1" });
	try {
		const lines = createInterface({ input: server.stdout });
		const { url, admin } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		async function post(path: string, data: object) {
			const res = await page.request.post(url + "api/" + path, {
				headers: { Authorization: "Bearer " + admin },
				data,
			});
			expect(res.ok()).toBe(true);
			return res.json();
		}
		await post("conta", {
			email: "suporte@example.org",
			host: "imap.example.org",
			smtp: "smtp.example.org",
			senha: "teste",
		});
		const account = (await post("estado", { screen: "accounts" })).contas[0].id;
		const button = (name: string) =>
			page.getByRole("button", { name, exact: true });
		await page.goto(url + "app");
		await button("Usar token administrativo").click();
		await page.getByLabel("Token administrativo").fill(admin);
		await button("Entrar").click();
		const opens = page.getByRole("checkbox", {
			name: "Acompanhar aberturas em suporte@example.org",
		});
		await expect(opens).toBeVisible();
		await expect(opens).not.toBeChecked();
		await expect(
			page.getByText(/só pedirão confirmação de leitura/),
		).toBeVisible();
		await opens.click();
		await expect(opens).toBeChecked();

		const { chave } = await post("agente", {
			nome: "Assistente",
			ler: true,
			enviar: true,
			contas: [account],
		});
		await client.connect(
			new StreamableHTTPClientTransport(new URL("mcp", url), {
				requestInit: { headers: { Authorization: "Bearer " + chave } },
			}),
		);
		const subject = "Confirmação do pedido";
		const to = "atendimento.financeiro.regional@example.org";
		const result = await client.callTool({
			name: "propose_email",
			arguments: { account, subject, to, text: "Texto reservado" },
		});
		expect(result.isError).toBeFalsy();

		await page.getByRole("button", { name: /^Aprovações/ }).click();
		await expect(
			page.getByText(/O acompanhamento de aberturas está ativo/),
		).toBeVisible();
		page.once("dialog", (dialog) => dialog.accept());
		await button("Aprovar e enviar").click();
		await expect(page.getByRole("status")).toContainText(
			"Confira o webmail sem reenviar",
		);
		await button("Atividade").click();
		const history = page.getByRole("region", { name: "Histórico de envios" });
		await expect(history.getByText(subject)).toBeVisible();
		await expect(history.getByText(to)).toBeVisible();
		await expect(history.getByText("Aceito pelo SMTP")).toBeVisible();
		await expect(
			history.getByText("Cópia em Enviados não confirmada"),
		).toBeVisible();
		await expect(history).not.toContainText("Texto reservado");
		await page.setViewportSize({ width: 320, height: 640 });
		const search = history.getByRole("searchbox");
		await search.fill("inexistente");
		await expect(
			history.getByText("Nenhum envio corresponde à busca."),
		).toBeVisible();
		await search.fill("FINANCEIRO");
		await expect(history.getByText(subject)).toBeVisible();
		const status = history.getByLabel("Filtrar envios por status");
		await status.selectOption("unanswered");
		await expect(history.getByText(subject)).toBeVisible();
		await history.getByText("Linha do tempo", { exact: true }).click();
		await expect(
			history.getByText("O servidor SMTP aceitou a mensagem."),
		).toBeVisible();
		await expect(
			history.getByText(/não conseguiu confirmar a cópia/),
		).toBeVisible();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(320);

		// Exercise incoming reports with synthetic data, without sending any mail.
		const state = await post("estado", { screen: "history" });
		const [original] = state.envios;
		const at = new Date(Date.parse(original.quando) + 60000).toISOString();
		for (const [assunto, types] of [
			["Devolução de teste", ["failed"]],
			["Confirmação de teste", ["delivered", "displayed", "replied"]],
		] as const) {
			state.envios.push({
				...original,
				assunto,
				id: crypto.randomUUID(),
				events: types.map((type) => ({ type, at })),
			});
		}
		await page.route("**/api/estado", (route) =>
			route.request().postDataJSON().screen === "history"
				? route.fulfill({ json: state })
				: route.continue(),
		);
		await button("Atualizar").click();
		await search.clear();
		await status.selectOption("failed");
		await expect(history.getByText("Devolução de teste")).toBeVisible();
		await expect(history.getByText(subject)).toHaveCount(0);
		for (const filter of ["delivered", "opened", "replied"]) {
			await status.selectOption(filter);
			await expect(history.getByText("Confirmação de teste")).toBeVisible();
			await expect(
				history.getByText("Resposta recebida", { exact: true }),
			).toBeVisible();
			await expect(
				history.getByText("Sinal de abertura", { exact: true }),
			).toBeVisible();
			await expect(history.getByText("Devolução de teste")).toHaveCount(0);
		}
		await status.selectOption("unanswered");
		await expect(history.getByText(subject)).toBeVisible();
		await expect(history.getByText("Devolução de teste")).toHaveCount(0);
		await expect(history.getByText("Confirmação de teste")).toHaveCount(0);
		await button("Menu").click();
		await button("Contas").click();
		await expect(opens).toBeChecked();
		await opens.click();
		await expect(opens).not.toBeChecked();
	} finally {
		await client.close();
		server.kill();
	}
});
