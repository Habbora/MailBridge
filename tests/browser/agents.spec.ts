import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

test.use({
	isMobile: true,
	hasTouch: true,
	viewport: { width: 320, height: 640 },
	timezoneId: "America/Fortaleza",
});

test("no celular, distingue autorizações de mesmo nome e revoga apenas o ID escolhido", async ({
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
		const post = async (path: string, data: object) => {
			const result = await page.request.post(url + "api/" + path, {
				headers: { Authorization: "Bearer " + admin, "X-MailBridge": "panel" },
				data,
			});
			expect(result.ok(), path).toBe(true);
			return result.json();
		};
		await post("token", {});
		await post("conta", {
			email: "caixa@example.com",
			host: "imap.example.com",
			senha: "teste",
		});
		const state = () => post("estado", { screen: "agents" });
		const grant = { nome: "ChatGPT", contas: [(await state()).contas[0].id] };
		await post("agente", grant);
		const [old] = (await state()).agentes;
		await post("agente", grant);
		const current = (await state()).agentes.find((a) => a.id !== old.id);
		expect(current.autorizadoEm).toBeTruthy();
		const oldId = old.id.slice(0, 8);
		const currentId = current.id.slice(0, 8);

		// Simulate an older grant that only has an audit timestamp. Keep the
		// real identifiers and revoke through the normal API.
		await page.route(url + "api/estado", async (route) => {
			const response = await route.fetch();
			const data = await response.json();
			const legacy = data.agentes?.find((a) => a.id === old.id);
			if (legacy) {
				delete legacy.autorizadoEm;
				delete legacy.origemAutorizacao;
				legacy.primeiroUsoEm = "2026-02-20T21:45:00.000Z";
				legacy.ultimoUsoEm = "2026-03-02T02:10:11.000Z";
			}
			await route.fulfill({ response, json: data });
		});
		await page.goto(url + "app/agents");
		const rows = page.getByRole("article", { name: /ChatGPT/ });
		const previousRow = rows.filter({ hasText: "ID " + oldId });
		const currentRow = rows.filter({ hasText: "ID " + currentId });
		await expect(rows).toHaveCount(2);
		await expect(previousRow).toContainText("Data de autorização indisponível");
		await expect(previousRow).toContainText("Primeiro uso no histórico");
		await expect(previousRow).toContainText("20/02/2026, 18:45:00");
		await expect(previousRow).toContainText("Último uso registrado");
		await expect(previousRow).toContainText("01/03/2026, 23:10:11");
		await expect(previousRow).not.toContainText("Token manual");
		await expect(currentRow).toContainText("Token manual");
		await expect(currentRow).toContainText("Autorizado em");
		const local = await page.evaluate(
			(iso: string) => new Date(iso).toLocaleString("pt-BR"),
			current.autorizadoEm,
		);
		await expect(currentRow.locator("time")).toHaveAttribute(
			"datetime",
			current.autorizadoEm,
		);
		await expect(currentRow).toContainText(local);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(320);

		const prompts: string[] = [];
		page.on("dialog", (dialog) => {
			prompts.push(dialog.message());
			return prompts.length === 1 ? dialog.dismiss() : dialog.accept();
		});
		await currentRow.getByRole("button", { name: /Revogar/ }).tap();
		expect(prompts[0]).toContain(currentId);
		expect(prompts[0]).toContain(local);
		expect((await state()).agentes).toHaveLength(2);

		const removed = page.waitForResponse(url + "api/remover");
		await previousRow.getByRole("button", { name: /Revogar/ }).tap();
		const response = await removed;
		expect(prompts[1]).toContain(oldId);
		expect(prompts[1]).toContain("01/03/2026, 23:10:11");
		expect(prompts[1]).not.toContain(currentId);
		expect(response.request().postDataJSON()).toEqual({ id: old.id });
		expect(response.ok()).toBe(true);
		await expect(previousRow).toHaveCount(0);
		await expect(currentRow).toBeVisible();
		expect((await state()).agentes.map((a) => a.id)).toEqual([current.id]);
	} finally {
		server.kill();
	}
});
