import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
test("landing pública, simulação por caixa e acesso ao painel em celular", async ({
	page,
}, testInfo) => {
	const child = spawn("bun", ["tests/frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
		const lines = createInterface({ input: child.stdout });
		const { url } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		await page.goto(url);
		await expect(
			page.getByRole("heading", { name: /Seu e-mail na IA/ }),
		).toBeVisible();
		await expect(page.getByText("Plano inicial")).toBeVisible();
		await page.getByRole("button", { name: "Comercial" }).click();
		await expect(page.getByText("vendas@exemplo.com")).toBeVisible();
		for (const width of [1440, 390, 320]) {
			await page.setViewportSize({ width, height: 910 });
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(width);
			await page.screenshot({
				path: testInfo.outputPath("home-" + width + ".png"),
			});
		}
		await page.getByRole("link", { name: "Entrar" }).click();
		await expect(page.getByLabel("E-mail ou usuário")).toBeVisible();
	} finally {
		child.kill();
	}
});
