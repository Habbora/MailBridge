import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
	protocolCatalog,
	describeTools,
	type Permissions,
} from "../../packages/core/tools";
import { internalArguments } from "../../packages/core/mcp-english";
import { mcpFailure } from "../../packages/core/mcp-errors";
import { englishResult } from "../../packages/core/mcp-result";
import {
	CallToolRequestSchema,
	ErrorCode,
	ListToolsRequestSchema,
	McpError,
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
	// The SDK validates the JSON-RPC envelope. Keep the tool schema here so
	// schema failures can return safe structured guidance before calling the API.
	const server = new Server(
		{ name: "mailbridge", version: "4.2.0" },
		{ capabilities: { tools: { listChanged: true } } },
	);
	const tools = protocolCatalog(permissions).map((tool) => ({
		...tool,
		schema: z.object(tool.shape).strict(),
	}));
	server.setRequestHandler(ListToolsRequestSchema, () => ({
		tools: tools.map(({ name, operation, description, schema, readOnly }) => ({
			name,
			description,
			_meta: {
				...(operation === "importar_pdf"
					? { "openai/fileParams": ["file"] }
					: {}),
				securitySchemes: [{ type: "oauth2", scopes: ["mailbridge"] }],
			},
			inputSchema: z.toJSONSchema(schema, { target: "draft-07", io: "input" }),
			annotations: { readOnlyHint: readOnly },
		})),
	}));
	server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
		if (params.task)
			throw new McpError(ErrorCode.InvalidParams, "Tasks are not supported.");
		const tool = tools.find((entry) => entry.name === params.name);
		if (!tool) return mcpFailure("TOOL_UNAVAILABLE", "validation");
		const { name, operation, schema, readOnly } = tool;
		const parsed = schema.safeParse(params.arguments ?? {});
		if (!parsed.success) {
			if (
				typeof params.arguments?.folder === "string" &&
				parsed.error.issues.some((issue) => issue.path[0] === "folder")
			)
				return mcpFailure("INVALID_FOLDER_PATH", "validation", name);
			return mcpFailure(
				"INVALID_ARGUMENT",
				"validation",
				name,
				name === "create_folder"
					? "Provide only account (the UUID from list_accounts) and folder (an exact, nonempty path)."
					: undefined,
			);
		}
		try {
			return englishResult(
				await execute(operation, internalArguments(parsed.data)),
			);
		} catch {
			return mcpFailure(
				readOnly ? "ACCESS_OR_SERVICE_UNAVAILABLE" : "OPERATION_UNCONFIRMED",
				"transport",
				name,
			);
		}
	});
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
