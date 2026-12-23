import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import { describeTools, protocolCatalog } from "../../packages/core/tools";
import { agente } from "../../packages/core/schemas";
test("documentação pública isolada do painel e do backend", async ({
	page,
	request,
}) => {
	const socket = createServer().listen(0, "127.0.0.1");
	await once(socket, "listening");
	const port = String((socket.address() as AddressInfo).port);
	const url = "http://127.0.0.1:" + port;
	socket.close();
	await once(socket, "close");
	const child = spawn("bun", ["server.ts"], {
		cwd: "apps/web",
		windowsHide: true,
		env: {
			...process.env,
			PUBLIC_ORIGIN: url,
			PORT: port,
			API_URL: "http://127.0.0.1:1",
		},
	});
	try {
		await expect
			.poll(async () =>
				request
					.get(url + "/healthz")
					.then((r) => r.status())
					.catch(() => 0),
			)
			.toBe(200);
		await page.goto(url + "/docs");
		await expect(
			page.getByRole("link", { name: "Baixar ícone PNG" }),
		).toHaveAttribute("href", "/mailbridge.png");
		expect(
			(await request.get(url + "/mailbridge.png")).headers()["content-type"],
		).toContain("image/png");
		await expect(
			page.getByRole("link", { name: "Baixar plugin em ZIP" }),
		).toHaveAttribute("href", "/mailbridge-plugin.zip");
		for (const name of [
			"OpenAI · Responses API",
			"Claude Code",
			"n8n",
			"Codex",
		])
			await expect(
				page.getByRole("heading", { name, exact: true }),
			).toBeVisible();
		await page
			.context()
			.grantPermissions(["clipboard-read", "clipboard-write"]);
		await page.getByRole("button", { name: "Copiar" }).first().click();
		await expect(page.getByText("Copiado!")).toBeVisible();
		await page.setViewportSize({ width: 390, height: 844 });
		const permissions = {
			ler: true,
			anexos: true,
			enviar: true,
			organizar: true,
			autoMover: true,
			rascunhos: true,
			apagar: true,
			autoApagar: true,
			restaurar: true,
			editar: true,
			autoEnviar: true,
			gerenciar: true,
		};
		const catalog = protocolCatalog(permissions);
		const narrow = async () =>
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(390);
		for (const [prefix, locale, heading, apiTitle, copied] of [
			["", "pt-BR", "Conecte seu agente", "API do painel", "Copiado!"],
			["/en", "en", "Connect your agent", "Dashboard API", "Copied!"],
			["/es", "es-ES", "Conecta tu agente", "API del panel", "¡Copiado!"],
		]) {
			const root = url + "/docs" + prefix;
			await page.goto(root + "/");
			await expect(page.locator("html")).toHaveAttribute("lang", locale);
			await expect(page.locator("h1")).toHaveText(heading);
			await expect(page.locator("header a").last()).toHaveAttribute(
				"href",
				"/app?lang=" + locale,
			);
			await expect(page.locator("pre").nth(1)).toContainText(
				'["list_accounts", "search_messages", "read_message"]',
			);
			await page.locator("button.copy").first().click();
			await expect(page.getByText(copied)).toBeVisible();
			await narrow();
			await page.getByRole("link", { name: apiTitle, exact: true }).click();
			await expect(page).toHaveURL(root + "/api");
			await page.getByRole("searchbox").fill("/api/agente");
			await expect(page.locator("article:visible")).toHaveCount(1);
			expect(
				agente.safeParse(
					JSON.parse(await page.locator("pre").last().innerText()),
				).success,
			).toBe(true);
			await narrow();
			await page.goto(root + "/mcp");
			await expect(page.locator("article")).toHaveCount(catalog.length);
			await expect(page.locator("main")).toContainText("sentCopy");
			for (const term of ["propose_reply", "afterUid", "read_message"]) {
				await page.getByRole("searchbox").fill(term);
				await expect(page.locator("article:visible")).toHaveCount(1);
			}
			await page.getByRole("searchbox").clear();
			await expect(page.locator("article:visible")).toHaveCount(catalog.length);
			const snippets = await page.locator("pre code").allTextContents();
			const ids = new Set<number>();
			for (const s of snippets.slice(1)) {
				const call = JSON.parse(s);
				const tool = catalog.find((t) => t.name === call.params.name);
				expect(tool).toBeDefined();
				expect(
					z.object(tool!.shape).strict().safeParse(call.params.arguments)
						.success,
				).toBe(true);
				expect(ids.has(call.id)).toBe(false);
				ids.add(call.id);
			}
			expect(ids.size).toBeGreaterThanOrEqual(10);
			await narrow();
			await page.getByRole("link", { name: "Español", exact: true }).click();
			await expect(page).toHaveURL(url + "/docs/es/mcp");
		}
		const schema = await (await request.get(url + "/docs/tools.json")).json();
		expect(schema.tools).toHaveLength(catalog.length);
		expect(schema.tools).toEqual(describeTools(permissions));
		const guide = await request.get(url + "/llms.txt");
		expect(guide.headers()["content-type"]).toContain("text/plain");
		const text = await guide.text();
		for (const t of schema.tools) expect(text).toContain(t.name);
		expect(text).toContain("nextCursor");
		expect(text).toContain("autoMove");
		expect(text).toContain("autoTrash");
		expect(text).not.toMatch(
			/\b(?:listar_pastas|proximoCursor|propor_resposta|enviar_email)\b/,
		);
		expect((await request.get(url + "/docs/secret")).status()).toBe(404);
		expect((await request.get(url + "/docs/api/")).status()).toBe(200);
	} finally {
		child.kill();
	}
});
