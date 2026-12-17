import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
test("Conectar ChatGPT pelo navegador sem copiar token MCP", async ({
	page,
}) => {
	const child = spawn("bun", ["tests/frontend.ts"], {
		windowsHide: true,
		stdio: ["ignore", "pipe", "inherit"],
	});
	try {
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
		await expect(page.getByLabel("Ler corpo das mensagens")).not.toBeChecked();
		await page.getByLabel("teste@example.com").check();
		await page.getByText("Autorizar ChatGPT").click();
		await page.waitForURL(redirect_uri + "?**", { timeout: 6000 });
		expect(new URL(page.url()).searchParams.get("code")).toBeTruthy();
	} finally {
		child.kill();
	}
});
