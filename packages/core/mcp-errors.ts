import type { Limite } from "./control";

const guidance = {
	FOLDER_NOT_AUTHORIZED:
		"This folder path is not authorized. Ask the mailbox owner to review this agent's folder permissions.",
	FOLDER_CREATION_DISABLED:
		"Folder creation is disabled for this account. Ask the owner to review the agent's permissions.",
	FOLDER_ALREADY_EXISTS:
		"The folder already exists. Check list_folders for the exact path.",
	IMAP_CREATE_DENIED:
		"The IMAP server denied folder creation. Ask the mailbox owner to check creation rights with the provider.",
	FOLDER_LIMIT_REACHED:
		"This account already has 100 authorized paths. Ask the owner to review this agent's folders.",
	INVALID_FOLDER_PATH:
		"Invalid folder path. Check the full path, namespace prefix, delimiter and parent folder.",
	OPERATION_UNCONFIRMED:
		"Could not confirm this operation. Check the mailbox and dashboard before retrying. Do not repeat it automatically.",
	INVALID_ARGUMENT:
		"Check the required fields and argument types in tools/list.",
	TOOL_UNAVAILABLE:
		"Check tools/list for the tools available to this authorization.",
	ACCESS_OR_SERVICE_UNAVAILABLE:
		"Check the account and folder permissions, connection and message identifiers.",
	SEARCH_FAILED: "Check the search filters and message identifiers.",
	ORGANIZATION_FAILED: "Check the mailbox and dashboard before retrying.",
	SMTP_REJECTED:
		"The SMTP server rejected the submission. Do not resend automatically.",
};
export type McpProblemCode = keyof typeof guidance;

export class McpProblem extends Error {
	constructor(public readonly code: McpProblemCode) {
		super(guidance[code]);
	}
}

type Stage = "validation" | "api" | "imap" | "transport" | "http";
type Failure = {
	code:
		| McpProblemCode
		| "RATE_LIMITED"
		| "MONTHLY_QUOTA_EXHAUSTED"
		| "QUOTA_RESERVED";
	retryable: boolean;
	suggestedAction: string;
	scope?: Limite["scope"];
	category?: Limite["category"];
	retryAfterSeconds?: number;
};

// Tool names must come from the server catalog. Never log the request, error
// message, folder, address, provider response or an ID supplied by the client.
function failure(stage: Stage, tool: string | undefined, details: Failure) {
	const correlationId = crypto.randomUUID();
	const { code, scope, category, retryAfterSeconds } = details;
	console.warn(
		JSON.stringify({
			event: "mailbridge.mcp.failure",
			correlationId,
			stage,
			tool,
			code,
			scope,
			category,
			retryAfterSeconds,
		}),
	);
	return {
		isError: true as const,
		content: [{ type: "text" as const, text: details.suggestedAction }],
		structuredContent: { ...details, stage, correlationId },
	};
}

export function mcpFailure(
	code: McpProblemCode,
	stage: Stage,
	tool?: string,
	suggestedAction = guidance[code],
) {
	return failure(stage, tool, { code, retryable: false, suggestedAction });
}

// A limiter rejects before starting the protected operation. Never turn a
// timeout or an unconfirmed write into permission to retry.
export function limitFailure(
	error: Limite,
	tool?: string,
	stage: Stage = "api",
) {
	const { scope, category, segundos } = error;
	if (scope === "monthly") {
		const label = category === "sentEmails" ? "sent emails" : category;
		return failure(stage, tool, {
			code: "MONTHLY_QUOTA_EXHAUSTED",
			scope,
			category,
			retryable: false,
			suggestedAction: `Monthly allowance for ${label} exhausted. Check your MailBridge subscription.`,
		});
	}
	const reserved = scope === "reservation";
	return failure(stage, tool, {
		code: reserved ? "QUOTA_RESERVED" : "RATE_LIMITED",
		scope,
		category,
		retryable: true,
		retryAfterSeconds: segundos,
		suggestedAction:
			(reserved
				? "Pending operations are using the remaining allowance."
				: `Rate limit reached (${scope}).`) +
			` Wait ${segundos} seconds before retrying once.`,
	});
}
