import { useMutation, useQueryClient } from "@tanstack/react-query";
import { t } from "./i18n";
import { api } from "./lib/api";

export function useSave() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ path, data }: { path: string; data: object }) =>
			api("platform/" + path, data),
		gcTime: 0,
		onSuccess: async () => {
			await Promise.all(
				["platform", "public-plans", "usuarios"].map((q) =>
					client.invalidateQueries({ queryKey: [q] }),
				),
			);
		},
	});
}
export function Result({
	save,
	text = t("Alterações salvas."),
}: {
	save: ReturnType<typeof useSave>;
	text?: string;
}) {
	return save.isError ? (
		<p className="text-rose-700" role="alert">
			{save.error.message}
		</p>
	) : save.isSuccess ? (
		<p role="status" className="text-teal-800">
			{text}
		</p>
	) : null;
}
