import { expect, test } from "bun:test";
import { mcp } from "../../apps/mcp";
import { Limite } from "../../packages/core/control";
import { limitFailure, mcpFailure } from "../../packages/core/mcp-errors";
import { englishResult } from "../../packages/core/mcp-result";

const permissions = {
	ler: false,
	anexos: false,
	enviar: true,
	rascunhos: false,
	organizar: true,
};

async function request(
	method: string,
	params: object,
	execute: Parameters<typeof mcp>[2],
) {
	const response = await mcp(
		new Request("https://example.org/mcp", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
		}),
		permissions,
		execute,
	);
	expect(response.status).toBe(200);
	return (await response.json()).result;
}

test("o MCP distingue validação, autorização, IMAP e transporte sem expor argumentos", async () => {
	const account = crypto.randomUUID();
	const folder = "Newsletters e Ofertas";
	let attempts = 0;
	const execute = async (operation: string, args: unknown) => {
		attempts++;
		expect(operation).toBe("criar_pasta");
		expect(args).toEqual({ conta: account, pasta: folder });
		if (attempts === 1)
			return mcpFailure("FOLDER_NOT_AUTHORIZED", "api", "create_folder");
		if (attempts === 2)
			return mcpFailure("FOLDER_ALREADY_EXISTS", "imap", "create_folder");
		throw Error("private response");
	};
	const call = (args: object) =>
		request("tools/call", { name: "create_folder", arguments: args }, execute);
	const catalog = await request("tools/list", {}, execute);
	const create = catalog.tools.find((entry) => entry.name === "create_folder");
	expect(create.inputSchema.required).toEqual(["account", "folder"]);
	expect(create.inputSchema.additionalProperties).toBeFalse();
	expect(create.annotations.readOnlyHint).toBeFalse();
	expect(create._meta.securitySchemes).toEqual([
		{ type: "oauth2", scopes: ["mailbridge"] },
	]);
	for (const args of [
		{ account },
		{ folder },
		{ account, folder, secret: true },
	]) {
		const result = await call(args);
		expect(result.isError).toBeTrue();
		expect(result.structuredContent).toMatchObject({
			code: "INVALID_ARGUMENT",
			stage: "validation",
			retryable: false,
		});
		expect(result.content[0].text).toContain("list_accounts");
		expect(JSON.stringify(result)).not.toContain("secret");
	}
	expect((await call({ account, folder: "A*" })).structuredContent.code).toBe(
		"INVALID_FOLDER_PATH",
	);
	expect(attempts).toBe(0);
	const ids = new Set<string>();
	for (const [stage, code] of [
		["api", "FOLDER_NOT_AUTHORIZED"],
		["imap", "FOLDER_ALREADY_EXISTS"],
		["transport", "OPERATION_UNCONFIRMED"],
	]) {
		const result = await call({ account, folder });
		expect(result.isError).toBeTrue();
		expect(result.structuredContent).toMatchObject({
			code,
			stage,
			retryable: false,
		});
		expect(result.content[0].text).toBe(
			result.structuredContent.suggestedAction,
		);
		expect(result.structuredContent.retryAfterSeconds).toBeUndefined();
		for (const hidden of [account, folder, "private response"])
			expect(JSON.stringify(result)).not.toContain(hidden);
		ids.add(result.structuredContent.correlationId);
	}
	expect(attempts).toBe(3);
	expect(ids.size).toBe(3);
});

test("reservas temporárias e franquia mensal têm orientações distintas", () => {
	const tool = "move_messages";
	const reserved = englishResult(
		limitFailure(new Limite(30, "reservation", "changes"), tool),
	);
	const exhausted = englishResult(
		limitFailure(new Limite(3000, "monthly", "changes"), tool),
	);
	expect(reserved.structuredContent).toMatchObject({
		code: "QUOTA_RESERVED",
		scope: "reservation",
		category: "changes",
		retryable: true,
		retryAfterSeconds: 30,
	});
	expect(exhausted.structuredContent).toMatchObject({
		code: "MONTHLY_QUOTA_EXHAUSTED",
		scope: "monthly",
		category: "changes",
		retryable: false,
	});
	expect(exhausted.structuredContent).not.toHaveProperty("retryAfterSeconds");
	expect(JSON.stringify(exhausted.content)).toContain(
		"Monthly allowance for changes exhausted",
	);
});
