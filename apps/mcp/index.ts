import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
	protocolCatalog,
	describeTools,
	type Permissions,
} from "../../packages/core/tools";
import { internalArguments } from "../../packages/core/mcp-english";
import { englishResult } from "../../packages/core/mcp-result";
import {
	SUPPORTED_PROTOCOL_VERSIONS,
	type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";

// Only the permission combinations are cached, never an agent or a token.
const revisions = new Map<string, string>();
function revision(permissions: Permissions) {
	const key = JSON.stringify(permissions);
	let value = revisions.get(key);
	if (!value) {
		value = createHash("sha256")
			.update(JSON.stringify(describeTools(permissions)))
			.digest("base64url");
		revisions.set(key, value);
	}
	return value;
}

function toolUpdates(req: Request, permissions: Permissions) {
	const version = req.headers.get("mcp-protocol-version");
	const acceptsStream = req.headers
		.get("accept")
		?.split(",")
		.some(
			(type) => type.split(";")[0].trim().toLowerCase() === "text/event-stream",
		);
	// Older transports don't understand empty SSE priming events.
	if (
		req.method !== "GET" ||
		!acceptsStream ||
		!version ||
		version < "2025-11-25"
	)
		return new Response(null, { status: 405, headers: { Allow: "POST" } });
	if (!SUPPORTED_PROTOCOL_VERSIONS.includes(version))
		return new Response(null, { status: 400 });

	// Each short SSE stream is authenticated anew, including across deployments.
	// The cursor is only a comparison hint. It cannot grant access to any tool.
	const current = revision(permissions);
	const previous = req.headers.get("last-event-id")?.split(".", 1)[0];
	const data =
		previous && previous !== current
			? JSON.stringify({
					jsonrpc: "2.0",
					method: "notifications/tools/list_changed",
				})
			: "";
	return new Response(
		`id: ${current}.${randomUUID()}\nretry: 60000\ndata: ${data}\n\n`,
		{
			headers: {
				"content-type": "text/event-stream",
				"cache-control": "private, no-store, no-transform",
			},
		},
	);
}

export async function mcp(
	req: Request,
	permissions: Permissions,
	execute: (name: string, args: unknown) => Promise<CallToolResult>,
) {
	if (req.method !== "POST") return toolUpdates(req, permissions);
	const server = new McpServer({ name: "mailbridge", version: "4.1.0" });
	for (const {
		name,
		operation,
		description,
		shape,
		readOnly,
	} of protocolCatalog(permissions)) {
		server.registerTool(
			name,
			{
				description,
				_meta: {
					...(operation === "importar_pdf"
						? { "openai/fileParams": ["file"] }
						: {}),
					securitySchemes: [{ type: "oauth2", scopes: ["mailbridge"] }],
				},
				inputSchema: z.object(shape).strict(),
				annotations: { readOnlyHint: readOnly },
			},
			async (args: unknown) => {
				try {
					return englishResult(
						await execute(operation, internalArguments(args)),
					);
				} catch {
					// A timeout is not evidence that the remote action did not run.
					return {
						isError: true,
						content: [
							{
								type: "text",
								text: readOnly
									? "Access denied or MailBridge unavailable."
									: "Could not confirm this operation. Check the mailbox and dashboard before retrying. Do not repeat it automatically.",
							},
						],
					};
				}
			},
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
