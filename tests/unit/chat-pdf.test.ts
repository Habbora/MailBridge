import { expect, test } from "bun:test";
import { chatPdf, pdfBytes } from "../../apps/api/chat-pdf";
test("PDF do chat usa apenas URL temporária HTTPS confiável sem redirecionamento", async () => {
	const pdf = Buffer.from("%PDF-1.4\n%%EOF");
	let calls = 0;
	const download = async (_url, options) => {
		calls++;
		expect(options.redirect).toBe("error");
		expect(options.credentials).toBe("omit");
		return new Response(pdf);
	};
	const load = (download_url: string) =>
		chatPdf({ download_url, file_name: "teste.pdf" }, download as typeof fetch);
	for (const url of [
		"file:///local.pdf",
		"http://a.oaiusercontent.com/x",
		"https://a.oaiusercontent.com.evil.test/x",
		"https://a.oaiusercontent.com@localhost/x",
		"https://127.0.0.1/x",
		"https://a.oaiusercontent.com:9443/x",
	])
		await expect(load(url)).rejects.toThrow();
	expect(calls).toBe(0);
	expect(
		(await load("https://files.oaiusercontent.com/test")).content.equals(pdf),
	).toBeTrue();
	expect(calls).toBe(1);
	await expect(pdfBytes(new Response("<html>"))).rejects.toThrow();
	await expect(
		pdfBytes(new Response(Buffer.alloc(16 * 1024 ** 2 + 1))),
	).rejects.toThrow();
});
