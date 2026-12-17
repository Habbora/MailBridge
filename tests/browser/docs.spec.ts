import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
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
		for (const path of ["/docs", "/docs/api", "/docs/mcp"]) {
			await page.goto(url + path);
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(390);
		}
		await expect(page.locator("article")).toHaveCount(9);
		await page.getByRole("searchbox").fill("propor_resposta");
		await expect(page.locator("article:visible")).toHaveCount(1);
		const schema = await (await request.get(url + "/docs/tools.json")).json();
		expect(schema.tools).toHaveLength(9);
		const guide = await request.get(url + "/llms.txt");
		expect(guide.headers()["content-type"]).toContain("text/plain");
		const text = await guide.text();
		for (const t of schema.tools) expect(text).toContain(t.name);
		expect((await request.get(url + "/docs/secret")).status()).toBe(404);
		expect((await request.get(url + "/docs/api/")).status()).toBe(200);
	} finally {
		child.kill();
	}
});
