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
		const second = "outra@example.com";
		for (const address of [email, second]) {
			const mailbox = await page.request.post(url + "api/conta", {
				headers: { Authorization: "Bearer " + admin },
				data: { email: address, host: "imap.example.com", senha: "teste" },
			});
			expect(mailbox.ok()).toBe(true);
		}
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
		await page.getByLabel(second, { exact: true }).tap();
		await page.getByText("Pastas de " + email).tap();
		const firstBox = page
			.locator("section")
			.filter({ hasText: "Pastas de " + email });
		await expect(firstBox.getByLabel("INBOX")).toBeChecked();
		const all = firstBox.getByRole("checkbox", {
			name: "Selecionar todas as pastas",
		});
		await all.tap();
		await expect(all).toBeChecked();
		await expect(firstBox.getByLabel("Arquivo", { exact: true })).toBeChecked();
		for (const path of ["Privado", "Drafts", "Trash"])
			await firstBox.getByLabel(path, { exact: true }).tap();
		await expect(all).toBeChecked({ indeterminate: true });
		await expect(firstBox.getByLabel("Privado")).not.toBeChecked();
		await firstBox.getByLabel("Criar pastas e mover mensagens").tap();
		const creation = "Criação de pastas";
		await expect(firstBox.getByLabel(creation)).toHaveValue("aprovacao");
		// A second mailbox exceeds the per-account limit. Never silently truncate it.
		await page.route(
			url + "api/pastas",
			(route) =>
				route.fulfill({
					json: {
						pastas: Array.from({ length: 100 }, (_, i) => ({
							pasta: "Arquivo/" + i,
						})),
					},
				}),
			{ times: 1 },
		);
		await page.getByText("Pastas de " + second).tap();
		const secondBox = page
			.locator("details")
			.filter({ hasText: "Pastas de " + second });
		await expect(
			secondBox.getByRole("checkbox", { name: "Selecionar todas as pastas" }),
		).toBeDisabled();
		await expect(
			secondBox.getByText("Selecione até 100 pastas por caixa."),
		).toBeVisible();
		await expect(secondBox.getByLabel("INBOX")).toBeChecked();
		await expect(
			secondBox.getByLabel("Arquivo/0", { exact: true }),
		).not.toBeChecked();
		const secondPermissions = page.locator("section").filter({
			hasText: "Pastas de " + second,
		});
		await secondPermissions.getByLabel("Criar pastas e mover mensagens").tap();
		await secondPermissions.getByLabel(creation).selectOption("desativada");
		const withoutApproval = "Mover entre pastas sem aprovação";
		await secondPermissions.getByLabel(withoutApproval).tap();
		await expect(firstBox.getByLabel(withoutApproval)).not.toBeChecked();
		await expect(firstBox.getByLabel(creation)).toHaveValue("aprovacao");
		await checkWidth();
		let message = "";
		page.once("dialog", (dialog) => {
			message = dialog.message();
			return dialog.accept();
		});
		await button("Gerar token MCP").tap();
		const key = await page
			.getByLabel("Token MCP", { exact: true })
			.inputValue();
		await button("Fechar").tap();
		expect(message).toContain(second);
		expect(message).toContain(withoutApproval);
		expect(message).not.toContain(email);
		await expect(
			page.locator("strong").filter({ hasText: withoutApproval }),
		).toBeVisible();
		await expect(page.getByText(/Criar pastas com aprovação/)).toBeVisible();
		await expect(page.getByText(/Criação de pastas desativada/)).toBeVisible();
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
		const accounts = await call("list_accounts");
		const { id: account, permissions } = accounts.find(
			(item: { email: string }) => item.email === email,
		);
		const other = accounts.find(
			(item: { email: string }) => item.email === second,
		);
		expect(other.permissions).toContain("autoMove");
		expect(other.permissions).not.toContain("autoTrash");
		expect(other.permissions).toContain("folderCreationDisabled");
		expect(permissions).toContain("proposeFolderCreation");
		expect(permissions).not.toContain("autoCreateFolder");
		expect((await call("list_folders", { account: other.id })).folders).toEqual(
			[{ folder: "INBOX" }],
		);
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

		const folder = "Newsletters e Ofertas";
		const create = await call("create_folder", { account, folder });
		expect((await call("create_folder", { account, folder })).id).toBe(
			create.id,
		);
		const visible = async () =>
			(await call("list_folders", { account })).folders;
		expect(await visible()).not.toContainEqual({ folder });
		await button("Atualizar").tap();
		await expect(preview).toHaveCount(1);
		await expect(preview).toContainText("Organizador");
		await expect(preview).toContainText(email);
		await expect(preview).toContainText(folder);
		await expect(preview).toContainText("Mover mensagens com aprovação");
		await expect(preview).not.toContainText("Ler corpo das mensagens");
		await checkWidth();
		const approve = button("Criar e autorizar esta pasta");
		page.once("dialog", (dialog) => dialog.accept());
		const accepted = page.waitForResponse(url + "api/decidir");
		await approve.tap();
		const creationResponse = await accepted;
		expect(creationResponse.request().postDataJSON()).toEqual({
			id: create.id,
			operacao: "criar_pasta",
			aprovar: true,
			autorizarPasta: true,
		});
		expect(creationResponse.ok()).toBe(true);
		await expect(page.getByRole("status")).toContainText("Pasta criada.");
		await expect(preview).toHaveCount(0);
		expect(await visible()).toContainEqual({ folder });

		const declined = await call("create_folder", {
			account,
			folder: "Recusar",
		});
		await button("Atualizar").tap();
		const rejected = page.waitForResponse(url + "api/decidir");
		await button("Recusar proposta").tap();
		expect((await rejected).request().postDataJSON()).toEqual({
			id: declined.id,
			aprovar: false,
		});
		await expect(preview).toHaveCount(0);
		expect(await visible()).not.toContainEqual({ folder: "Recusar" });
	} finally {
		await client.close();
		server.kill();
	}
});
