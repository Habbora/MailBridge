import { t } from "./i18n";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { FolderRoles } from "../../packages/core/models";
import { Button } from "./components/ui/button";
import { api } from "./lib/api";
import type { Controls } from "./useDashboard";

type Folder = { pasta: string; usoEspecial?: string };
type FolderList = { pastas: Folder[] };
const maxFolders = 100;
const reserved = (path: string) => /MBVault-/i.test(path.normalize("NFKC"));
const folderKey = (conta: string) => ["pastas", conta] as const;
const roles = [
	{ key: "rascunhos", flag: "\\drafts", label: t("Rascunhos") },
	{ key: "lixeira", flag: "\\trash", label: t("Lixeira") },
] as const;
const uses = new Map([
	["\\drafts", t("Rascunhos")],
	["\\trash", t("Lixeira")],
	["\\archive", t("Arquivo")],
	["\\sent", t("Enviados")],
	["\\junk", t("Spam")],
	["\\all", t("Todas as mensagens")],
	["\\flagged", t("Sinalizadas")],
	["\\inbox", t("Entrada")],
]);

function roleChoices(
	folders: Folder[],
	selected: string[],
	requested: FolderRoles = {},
) {
	const missing = roles.filter(
		({ flag }) => !folders.some((f) => f.usoEspecial?.toLowerCase() === flag),
	);
	const options = folders
		.filter(
			(f) =>
				!f.usoEspecial &&
				f.pasta.toUpperCase() !== "INBOX" &&
				selected.includes(f.pasta),
		)
		.map((f) => f.pasta);
	const assigned: FolderRoles = {};
	for (const { key } of missing) {
		const path = requested[key];
		if (
			path &&
			options.includes(path) &&
			requested.rascunhos !== requested.lixeira
		)
			assigned[key] = path;
	}
	return { missing, options, assigned };
}

export function authorizedRoles(
	client: QueryClient,
	conta: string,
	selected: string[],
	requested?: FolderRoles,
) {
	const query = client.getQueryState<FolderList>(folderKey(conta));
	if (!requested || query?.status !== "success" || !query.data) return;
	const { assigned } = roleChoices(query.data.pastas, selected, requested);
	if (assigned.rascunhos || assigned.lixeira) return assigned;
}

export function FolderRoleSummary({ assigned }: { assigned?: FolderRoles }) {
	return roles.map(({ key, label }) =>
		assigned?.[key] ? (
			<span className="block" key={key}>
				{label} — {assigned[key]}
			</span>
		) : null,
	);
}

export function FolderAccess({
	conta,
	email,
	agent,
}: {
	conta: string;
	email: string;
	agent: Controls["agent"];
}) {
	const permissions = agent.watch(`permissoes.${conta}`);
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const key = `pastas.${conta}` as const;
	const selected = agent.watch(key) ?? ["INBOX"];
	const roleKey = `especiais.${conta}` as const;
	const requested = agent.watch(roleKey);
	const folders = useQuery<FolderList>({
		queryKey: folderKey(conta),
		queryFn: () => api("pastas", { conta }),
		enabled: open,
		staleTime: 60_000,
	});
	const { missing, options, assigned } = roleChoices(
		folders.isSuccess ? folders.data.pastas : [],
		selected,
		requested,
	);
	useEffect(() => {
		if (roles.some(({ key }) => requested?.[key] !== assigned[key]))
			agent.setValue(roleKey, assigned);
	}, [agent, roleKey, requested, assigned]);
	const available = new Map<string, string | undefined>([["INBOX", undefined]]);
	for (const f of folders.data?.pastas ?? [])
		if (!reserved(f.pasta)) available.set(f.pasta, f.usoEspecial);
	for (const value of selected)
		if (!available.has(value)) available.set(value, undefined);
	const allSelected = selected.length === available.size;
	const overLimit = available.size > maxFolders;
	const valid =
		name.trim() &&
		!/[\x00-\x1f\x7f*%]/.test(name) &&
		!reserved(name) &&
		!selected.includes(name);
	return (
		<details
			className="min-w-0 rounded-xl border border-slate-200 p-3 wrap-anywhere"
			onToggle={(e) => setOpen(e.currentTarget.open)}
		>
			<summary className="cursor-pointer font-medium">
				{t("Pastas de {email}", { email })}
				<span className="mt-1 block text-xs font-normal text-teal-800">
					{selected.length > 3
						? t("{count} pastas selecionadas", { count: selected.length })
						: selected.join(", ") || t("Nenhuma pasta selecionada")}
					<FolderRoleSummary assigned={assigned} />
				</span>
			</summary>
			<div className="mt-3 grid grid-cols-1 gap-3">
				<small>
					{t(
						"Autorize apenas as pastas necessárias. Para mover mensagens, inclua a origem e o destino.",
					)}
				</small>
				{folders.isLoading && <p role="status">{t("Carregando pastas…")}</p>}
				{folders.isError && (
					<p role="alert">
						{t(
							"Não foi possível listar as pastas. Informe o caminho exato abaixo.",
						)}
					</p>
				)}
				{folders.isSuccess && (
					<>
						<label className="check rounded-lg bg-teal-50 p-2">
							<input
								type="checkbox"
								checked={allSelected}
								ref={(input) => {
									if (input)
										input.indeterminate = selected.length > 0 && !allSelected;
								}}
								disabled={overLimit || folders.isFetching}
								onChange={(e) =>
									agent.setValue(
										key,
										e.target.checked ? [...available.keys()] : [],
									)
								}
							/>
							<strong>{t("Selecionar todas as pastas")}</strong>
							<span
								aria-hidden="true"
								className="ml-auto shrink-0 text-xs tabular-nums text-teal-800"
							>
								{selected.length}/{available.size}
							</span>
						</label>
						{overLimit && (
							<small>
								{t("Selecione até {limit} pastas por caixa.", {
									limit: maxFolders,
								})}
							</small>
						)}
					</>
				)}
				<div className="max-h-64 overflow-y-auto space-y-2">
					{[...available].map(([path, use]) => (
						<label className="check" key={path}>
							<input
								type="checkbox"
								checked={selected.includes(path)}
								disabled={
									!selected.includes(path) && selected.length >= maxFolders
								}
								onChange={(e) =>
									agent.setValue(
										key,
										e.target.checked
											? [...selected, path]
											: selected.filter((x) => x !== path),
									)
								}
							/>
							<span>
								{path}
								{use && <small> · {uses.get(use.toLowerCase()) ?? use}</small>}
							</span>
						</label>
					))}
				</div>
				{folders.isSuccess && missing.length > 0 && (
					<div className="grid grid-cols-1 gap-3">
						<small>
							{t(
								"O servidor não identificou as funções abaixo. Se quiser defini-las, marque as pastas existentes acima e escolha uma para cada função.",
							)}
						</small>
						{missing.map(({ key, label }) => {
							if (key === "lixeira" && (permissions?.lixeiraVirtual ?? true))
								return null;
							const choices = options.filter(
								(path) =>
									path === assigned[key] ||
									!Object.values(assigned).includes(path),
							);
							return (
								<label key={key}>
									{label}
									<select
										disabled={!choices.length}
										value={assigned[key] ?? ""}
										onChange={(e) =>
											agent.setValue(roleKey, {
												...assigned,
												[key]: e.target.value || undefined,
											})
										}
									>
										<option value="">{t("Não definir")}</option>
										{choices.map((path) => (
											<option key={path} value={path}>
												{path}
											</option>
										))}
									</select>
								</label>
							);
						})}
					</div>
				)}
				<label>
					{t("Caminho exato de outra pasta")}
					<input
						value={name}
						onChange={(e) => setName(e.target.value)}
						maxLength={512}
						onKeyDown={(e) => {
							if (e.key === "Enter") e.preventDefault();
						}}
						autoCapitalize="none"
						autoCorrect="off"
						placeholder={t("Ex. Arquivo/Recibos")}
					/>
				</label>
				<small>
					{t("Você pode autorizar uma pasta que ainda será criada.")}
				</small>
				<Button
					type="button"
					variant="outline"
					disabled={!valid || selected.length >= maxFolders}
					onClick={() => {
						agent.setValue(key, [...selected, name]);
						setName("");
					}}
				>
					{t("Incluir pasta na autorização")}
				</Button>
			</div>
		</details>
	);
}
