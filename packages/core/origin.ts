export const publicOrigin = process.env.PUBLIC_ORIGIN || undefined;
export const challenge = (issuer: string) =>
	'Bearer resource_metadata="' +
	issuer +
	'/.well-known/oauth-protected-resource/mcp", scope="mailbridge"';
if (
	publicOrigin &&
	(!publicOrigin.startsWith("https://") ||
		new URL(publicOrigin).origin !== publicOrigin)
)
	throw Error("PUBLIC_ORIGIN deve ser uma origem HTTPS sem caminho");

export function acceptsOrigin(
	url: URL,
	origin: string | null,
	configured = publicOrigin,
) {
	if (configured)
		return (
			url.host === new URL(configured).host &&
			(!origin || origin === configured)
		);
	return (
		["127.0.0.1", "localhost"].includes(url.hostname) &&
		(!origin || origin === url.origin)
	);
}
