import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { catalog, type Permissions } from "../../packages/core/tools";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
export async function mcp(
	req: Request,
	permissions: Permissions,
	execute: (name: string, args: unknown) => Promise<CallToolResult>,
) {
	const server = new McpServer({ name: "mailbridge", version: "3.1.0" });
	for (const [name, { description, shape, readOnly }] of catalog(permissions)) {
		server.registerTool(
			name,
			{
				description,
				_meta: {
					securitySchemes: [{ type: "oauth2", scopes: ["mailbridge"] }],
				},
				inputSchema: shape,
				annotations: { readOnlyHint: readOnly },
			},
			async (args: unknown) => execute(name, args),
		);
	}
	const transport = new WebStandardStreamableHTTPServerTransport({
		sessionIdGenerator: undefined,
		enableJsonResponse: true,
	});
	await server.connect(transport);
	try {
		return await transport.handleRequest(req);
	} finally {
		await server.close();
	}
}
