export async function api(path: string, data: unknown = {}, token = "") {
	const response = await fetch("/api/" + path, {
		method: "POST",
		headers: {
			...(path === "token" ? { Authorization: "Bearer " + token } : {}),
			"X-MailBridge": "panel",
			"Content-Type": "application/json",
		},
		body: JSON.stringify(data),
	});
	const result = await response.json();
	if (response.status === 401 && path === "sessao") return null;
	if (response.status === 401 && !["login", "token", "senha"].includes(path))
		location.reload();
	if (!response.ok) throw Error(result.erro || "Token inválido.");
	return result;
}
export const date = (s: string) => new Date(s).toLocaleString("pt-BR");
