import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api } from "./lib/api";
import { Button } from "./components/ui/button";
export type Identity = {
	session: string;
	role: string;
	id?: string;
	email?: string;
};
type User = { id: string; email: string; role: string; active: boolean };
export function Users({ identity }: { identity: Identity }) {
	const admin = identity.role !== "operator";
	const [reset, setReset] = useState("");
	const list = useQuery<User[]>({
		queryKey: ["usuarios"],
		enabled: admin,
		queryFn: () => api(identity.session, "usuarios"),
	});
	const change = useMutation({
		mutationFn: async ({
			path,
			data,
		}: {
			path: string;
			data: unknown;
			form?: HTMLFormElement;
		}) => api(identity.session, path, data),
		onSuccess: (_, v) => {
			v.form?.reset();
			setReset("");
			if (v.path === "senha") location.reload();
			else void list.refetch();
		},
	});
	const save = (path: string, data: unknown, form?: HTMLFormElement) =>
		change.mutate({ path, data, form });
	const password = (
		<label>
			Nova senha
			<input
				required
				type="password"
				name="password"
				minLength={12}
				maxLength={256}
				autoComplete="new-password"
				placeholder="Mínimo de 12 caracteres"
			/>
		</label>
	);
	return (
		<section className="space-y-5">
			{identity.email && (
				<div className="card">
					<h2>{identity.email}</h2>
					{identity.role === "super" ? (
						<p>Superadministrador · Credenciais configuradas no Dokploy</p>
					) : (
						<form
							className="mt-3 max-w-md"
							onSubmit={(e) => {
								e.preventDefault();
								save(
									"senha",
									Object.fromEntries(new FormData(e.currentTarget)),
									e.currentTarget,
								);
							}}
						>
							<label>
								Senha atual
								<input
									required
									name="current"
									type="password"
									autoComplete="current-password"
								/>
							</label>
							{password}
							<Button disabled={change.isPending}>Alterar senha e sair</Button>
						</form>
					)}
				</div>
			)}
			{change.error && <p role="alert">{change.error.message}</p>}
			{change.isSuccess && <p role="status">Alterações salvas.</p>}
			{admin && (
				<>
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
						<h2>Novo usuário</h2>
						<p>
							Operadores gerenciam caixas, agentes e aprovações. Administradores
							também gerenciam usuários deste espaço.
						</p>
						<div className="grid md:grid-cols-3 gap-3">
							<label>
								E-mail do usuário
								<input type="email" required name="email" autoComplete="off" />
							</label>
							{password}
							<label>
								Perfil
								<select name="role">
									<option value="operator">Operador</option>
									<option value="admin">Administrador</option>
								</select>
							</label>
						</div>
						<Button className="self-start" disabled={change.isPending}>
							Criar usuário
						</Button>
					</form>
					<div className="card">
						<h2>Usuários do espaço</h2>
						{list.error && <p role="alert">{list.error.message}</p>}
						{list.data?.length === 0 && <p>Nenhum usuário cadastrado.</p>}
						{list.data?.map((u) => (
							<div className="row" key={u.id}>
								<div className="mr-auto">
									<b>{u.email}</b>
									<p>
										{u.role === "admin" ? "Administrador" : "Operador"} ·{" "}
										{u.active ? "Ativo" : "Inativo"}
									</p>
								</div>
								{identity.id !== u.id && (
									<>
										<Button
											disabled={change.isPending}
											variant="outline"
											onClick={() => {
												if (confirm("Alterar o perfil de " + u.email + "?"))
													save("usuarios/editar", {
														id: u.id,
														role: u.role === "admin" ? "operator" : "admin",
													});
											}}
										>
											{u.role === "admin"
												? "Tornar operador"
												: "Tornar administrador"}
										</Button>
										<Button
											variant="outline"
											onClick={() => setReset(reset === u.id ? "" : u.id)}
										>
											Redefinir senha
										</Button>
										<Button
											disabled={change.isPending}
											variant="destructive"
											onClick={() =>
												save("usuarios/editar", { id: u.id, active: !u.active })
											}
										>
											{u.active ? "Desativar" : "Ativar"}
										</Button>
										{reset === u.id && (
											<form
												className="w-full"
												onSubmit={(e) => {
													e.preventDefault();
													save(
														"usuarios/editar",
														{
															id: u.id,
															password: new FormData(e.currentTarget).get(
																"password",
															),
														},
														e.currentTarget,
													);
												}}
											>
												{password}
												<Button disabled={change.isPending}>
													Salvar nova senha
												</Button>
											</form>
										)}
									</>
								)}
							</div>
						))}
					</div>
				</>
			)}
		</section>
	);
}
