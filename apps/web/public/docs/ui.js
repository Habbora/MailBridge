const search = document.querySelector("input[type=search]");
search?.addEventListener("input", () => {
	const filter = search.value.toLowerCase().trim();
	let count = 0;
	for (const item of document.querySelectorAll("article")) {
		item.hidden = !item.textContent.toLowerCase().includes(filter);
		if (!item.hidden) count++;
	}
	document.getElementById("empty").hidden = count !== 0;
});
for (const button of document.querySelectorAll(".copy")) {
	button.addEventListener("click", async () => {
		const code = button.parentElement.querySelector("code");
		try {
			await navigator.clipboard.writeText(code.textContent);
			button.textContent = "Copiado!";
		} catch {
			window.getSelection()?.selectAllChildren(code);
			button.textContent = "Selecione e copie";
		}
		setTimeout(() => (button.textContent = "Copiar"), 2000);
	});
}
