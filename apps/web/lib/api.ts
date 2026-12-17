export async function api(token: string, path: string, data: unknown = {}) {
	const response = await fetch("/api/" + path, {
		method: "POST",
		headers: {
			Authorization: "Bearer " + token,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(data),
	});
	const result = await response.json();
	if (response.status === 401 && token.startsWith("mbs_") && path !== "senha")
		location.reload();
	if (!response.ok) throw Error(result.erro || "Token inválido.");
	return result;
}
export const date = (s: string) => new Date(s).toLocaleString("pt-BR");
