import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";

test("administração da plataforma em celular, plano público e consumo individual", async ({
	page,
}) => {
	const password = randomUUID();
	const child = spawn("bun", ["tests/frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
		env: {
			...process.env,
			MAILBRIDGE_ADMIN_EMAIL: "admin",
			MAILBRIDGE_ADMIN_PASSWORD: password,
		},
	});
	try {
		const lines = createInterface({ input: child.stdout });
		const { url } = JSON.parse(
			(await lines[Symbol.asyncIterator]().next()).value!,
		);
		const email = "test-platform@example.org";
		const privilegedScripts: string[] = [];
		page.on("request", (request) => {
			if (new URL(request.url()).pathname.startsWith("/super/"))
				privilegedScripts.push(request.url());
		});
		const post = (path: string, data: object) =>
			page.request.post(new URL("/api/" + path, url).href, {
				data,
				headers: { "X-MailBridge": "panel" },
			});
		const narrow = async () =>
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(390);
		const button = (name: string) =>
			page.getByRole("button", { name, exact: true });
		async function usage() {
			await page.goto(new URL("/app", url).href);
			await button("Menu").click();
			expect(privilegedScripts).toHaveLength(0);
			await button("Uso e limites").click();
			await expect(
				page.getByRole("heading", { name: "Assinatura individual" }),
			).toBeVisible();
		}
		await page.setViewportSize({ width: 390, height: 844 });
		expect((await post("cadastro", { email, password })).ok()).toBeTruthy();
		expect((await post("platform/admin", {})).status()).toBe(403);
		expect(
			(await post("login", { email: "admin", password })).ok(),
		).toBeTruthy();
		await usage();
		await expect(page).toHaveURL(url + "app/platform");
		await page.getByText("Planos e franquias", { exact: true }).click();
		expect(privilegedScripts.length).toBeGreaterThan(0);
		const serverScript = privilegedScripts[0];
		const allowed = await page.request.get(serverScript);
		expect(allowed.status()).toBe(200);
		expect(allowed.headers()["cache-control"]).toContain("no-store");
		privilegedScripts.length = 0;
		await page.getByText("Novo plano", { exact: true }).click();
		await page
			.getByLabel("Nome do plano")
			.filter({ visible: true })
			.fill("Mensal teste");
		for (const [name, value] of [
			["Consultas", "10"],
			["Alterações", "5"],
			["Envios", "2"],
		]) {
			await page.getByRole("spinbutton", { name, exact: true }).fill(value);
		}
		await button("Criar plano").click();
		await expect(page.getByText("Mensal teste · Sem custo")).toBeVisible();
		await page.getByText("Usuários e assinaturas", { exact: true }).click();
		await page
			.getByRole("combobox", { name: "Plano de " + email })
			.selectOption({ label: "Mensal teste" });
		await button("Aplicar").click();
		await expect
			.poll(
				async () => (await (await post("platform/users", {})).json())[0].plan,
			)
			.toEqual(
				await page
					.getByRole("combobox", { name: "Plano de " + email })
					.inputValue(),
			);
		await page.getByText("Rodapés de e-mail", { exact: true }).click();
		await page
			.getByLabel("Aplicar nos envios e respostas dos clientes")
			.check();
		await page
			.getByLabel("Texto do rodapé")
			.last()
			.fill("Enviado com MailBridge");
		await button("Salvar rodapés").click();
		await expect
			.poll(
				async () =>
					(await (await post("platform/admin", {})).json()).footers.customer
						.text,
			)
			.toBe("Enviado com MailBridge");
		await page.getByText("Envio institucional e fila", { exact: true }).click();
		await narrow();
		await page.goto(url);
		await expect(
			page.getByRole("heading", { name: "Mensal teste" }),
		).toBeVisible();
		await narrow();
		expect((await post("login", { email, password })).ok()).toBeTruthy();
		await usage();
		await expect(page).toHaveURL(url + "app/usage");
		await expect(page.getByText("Mensal teste", { exact: true })).toBeVisible();
		await expect(
			page.getByRole("heading", { name: "Administração da plataforma" }),
		).toHaveCount(0);
		expect(privilegedScripts).toHaveLength(0);
		const forbidden = await page.request.get(serverScript);
		expect(forbidden.status()).toBe(403);
		expect(await forbidden.text()).toBe("");
		await narrow();
	} finally {
		child.kill();
	}
});
