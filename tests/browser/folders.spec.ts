import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

test.use({
	isMobile: true,
	hasTouch: true,
	viewport: { width: 320, height: 640 },
});

test("celular autoriza pastas, revisa a prévia MCP e aprova a movimentação", async ({
	page,
}) => {
	const server = spawn("bun", ["--no-env-file", "tests/frontend.ts"], {
		env: { ...process.env, TEST_FOLDERS: "1" },
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	const client = new Client({ name: "folders-mobile", version: "1" });
	try {
		const lines = createInterface({ input: server.stdout });
		const { url, admin } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		const email = "caixa@example.com";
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
			).toBeLessThanOrEqual(320);
		};
		await page.goto(new URL("/app", url).href);
		await button("Usar token administrativo").tap();
		await page.getByLabel("Token administrativo").fill(admin);
		await button("Entrar").tap();
		await button("Menu").tap();
		await button("Agentes").tap();
		await page.getByLabel("Nome do agente").fill("Organizador");
		await page.getByLabel(email, { exact: true }).tap();
		await page.getByText("Pastas de " + email).tap();
		await expect(page.getByLabel("INBOX")).toBeChecked();
		await page.getByLabel("Arquivo", { exact: true }).tap();
		await expect(page.getByLabel("Privado")).not.toBeChecked();
		await page.getByLabel("Criar pastas e mover mensagens").tap();
		await checkWidth();
		await button("Gerar token MCP").tap();
		const key = await page
			.getByLabel("Token MCP", { exact: true })
			.inputValue();
		await button("Fechar").tap();
		await client.connect(
			new StreamableHTTPClientTransport(new URL("mcp", url), {
				requestInit: { headers: { Authorization: "Bearer " + key } },
			}),
		);
		async function call(name: string, args = {}) {
			const result = await client.callTool({ name, arguments: args });
			expect(result.isError).toBeFalsy();
			const [part] = Array.isArray(result.content) ? result.content : [];
			expect(part?.type).toBe("text");
			return JSON.parse(part.text);
		}
		const [{ id: account }] = await call("list_accounts");
		expect((await call("list_folders", { account })).folders).toEqual([
			{ folder: "INBOX" },
			{ folder: "Arquivo" },
		]);
		const proposal = await call("move_messages", {
			account,
			folder: "INBOX",
			destination: "Arquivo",
			uidValidity: "42",
			uids: [1, 2],
		});
		const status = () => call("status", { account, folder: "Arquivo" });
		expect((await status()).total).toBe(0);
		await button("Atualizar").tap();
		await button("Menu").tap();
		await page.getByRole("button", { name: /^Aprovações/ }).tap();
		const preview = page.getByRole("article");
		await expect(
			preview.getByRole("heading", { name: "Mover mensagens" }),
		).toBeVisible();
		await expect(preview).toContainText("Pasta INBOX · UIDVALIDITY 42");
		await expect(preview).toContainText("Destino Arquivo · UIDVALIDITY 70");
		await expect(preview.getByRole("listitem")).toHaveText([
			/UID 1 .*financeiro@example.com.*Recibo de teste 1/,
			/UID 2 .*financeiro@example.com.*Recibo de teste 2/,
		]);
		await checkWidth();
		page.once("dialog", (dialog) => dialog.accept());
		const response = page.waitForResponse(url + "api/decidir");
		await button("Mover mensagens").tap();
		const decision = await response;
		expect(decision.request().postDataJSON()).toEqual({
			id: proposal.id,
			aprovar: true,
			operacao: "mover_mensagens",
		});
		expect(decision.ok()).toBe(true);
		await expect(page.getByRole("status")).toContainText("1 → 11, 2 → 12");
		await expect(page.getByText("Nenhuma proposta pendente.")).toBeVisible();
		expect((await status()).total).toBe(2);
		await checkWidth();
	} finally {
		await client.close();
		server.kill();
	}
});
