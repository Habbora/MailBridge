import { t } from "./i18n";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./lib/api";
import { Button } from "./components/ui/button";
import { NewPassword } from "./NewPassword";
import { authOptions } from "./AuthClient";
import type { Identity } from "./Users";
type User = { id: string; email: string; role: string; active: boolean };

export default function AdminUsers({ identity }: { identity: Identity }) {
	const options = useQuery({
		queryKey: ["auth-options"],
		queryFn: authOptions,
	});
	const invite = options.data?.smtp;
	const list = useQuery<User[]>({
		queryKey: ["usuarios"],
		gcTime: 0,
		queryFn: () => api("usuarios"),
	});
	const [status, setStatus] = useState<"idle" | "pending" | "saved">("idle");
	const [error, setError] = useState("");
	const pending = status === "pending";

	// Passwords go straight to the API, never into the mutation cache.
	async function save(path: string, data: unknown, form?: HTMLFormElement) {
		if (pending) return;
		setError("");
		setStatus("pending");
		const password = form?.elements.namedItem("password");
		if (password instanceof HTMLInputElement) password.value = "";
		try {
			await api(path, data);
			form?.reset();
			setStatus("saved");
			void list.refetch();
		} catch (e) {
			if (path === "usuarios/criar") {
				void list.refetch();
				void options.refetch();
			}
			setError((e as Error).message);
			setStatus("idle");
		}
	}

	return (
		<>
			{error && <p role="alert">{error}</p>}
			{status === "saved" && <p role="status">{t("Alterações salvas.")}</p>}
			{options.error && <p role="alert">{options.error.message}</p>}
			{options.data && (
				<form
					className="card"
					onSubmit={(e) => {
						e.preventDefault();
						save(
							"usuarios/criar",
							Object.fromEntries(new FormData(e.currentTarget)),
							e.currentTarget,
						);
					}}
				>
					<h2>{t("Novo usuário")}</h2>
					<p>
						{t(
							"Operadores gerenciam caixas, agentes e aprovações. Administradores também gerenciam usuários deste espaço.",
						)}
					</p>
					<p>
						{invite
							? t(
									"O titular receberá um link de uso único para definir a senha. O link expira em 30 minutos.",
								)
							: t(
									"Sem envio de e-mails, a senha inicial só pode ser criada uma vez. Oriente o titular a trocá-la ao entrar.",
								)}
					</p>
					<div
						className={
							invite ? "grid md:grid-cols-2 gap-3" : "grid md:grid-cols-3 gap-3"
						}
					>
						<label>
							{t("E-mail do usuário")}
							<input type="email" required name="email" autoComplete="off" />
						</label>
						{!invite && <NewPassword />}
						<label>
							{t("Perfil")}
							<select name="role">
								<option value="operator">{t("Operador")}</option>
								<option value="admin">{t("Administrador")}</option>
							</select>
						</label>
					</div>
					<Button className="sm:self-start" disabled={pending}>
						{invite ? t("Enviar convite") : t("Criar usuário")}
					</Button>
				</form>
			)}
			<div className="card">
				<h2>{t("Usuários do espaço")}</h2>
				<p>
					{invite
						? t(
								"Para recuperar o acesso, o titular deve usar “Esqueci minha senha” no login com o e-mail confirmado ou um convite pendente.",
							)
						: t(
								"A recuperação de senha exige o envio institucional configurado e o e-mail confirmado pelo titular.",
							)}
				</p>
				{list.error && <p role="alert">{list.error.message}</p>}
				{list.data?.length === 0 && <p>{t("Nenhum usuário cadastrado.")}</p>}
				{list.data?.map((u) => (
					<div className="row max-sm:flex-col max-sm:items-stretch" key={u.id}>
						<div className="mr-auto">
							<b>{u.email}</b>
							<p>
								{u.role === "admin" ? t("Administrador") : t("Operador")} ·{" "}
								{u.active ? t("Ativo") : t("Inativo")}
							</p>
						</div>
						{identity.id !== u.id && (
							<>
								<Button
									disabled={pending}
									variant="outline"
									onClick={() => {
										if (
											confirm(
												t("Alterar o perfil de {email}?", {
													email: u.email,
												}),
											)
										)
											save("usuarios/editar", {
												id: u.id,
												role: u.role === "admin" ? "operator" : "admin",
											});
									}}
								>
									{u.role === "admin"
										? t("Tornar operador")
										: t("Tornar administrador")}
								</Button>
								<Button
									disabled={pending}
									variant="destructive"
									onClick={() =>
										save("usuarios/editar", { id: u.id, active: !u.active })
									}
								>
									{u.active ? t("Desativar") : t("Ativar")}
								</Button>
							</>
						)}
					</div>
				))}
			</div>
		</>
	);
}
