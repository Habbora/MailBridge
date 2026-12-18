import { createHash } from "node:crypto";
import { hash, token, vault } from "../../packages/core/crypto";
import { assignedMailbox } from "../../packages/core/models";
import { checkAccess } from "./agent-access";
import { scopeFor, stage } from "./attachments";
import type { Repository } from "../../packages/db";
import type Redis from "ioredis";

const max = 16 * 1024 ** 2;
export async function pdfBytes(response: Request | Response) {
	if (!response.body || Number(response.headers.get("content-length")) > max)
		throw Error();
	const reader = response.body.getReader();
	const chunks: Buffer[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.length;
			if (size > max) throw Error();
			chunks.push(Buffer.from(value));
		}
	} finally {
		await reader.cancel().catch(() => {});
	}
	const content = Buffer.concat(chunks);
	if (
		!content.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
		!content.subarray(-1024).includes("%%EOF")
	)
		throw Error();
	return content;
}

export async function chatPdf(
	file: { download_url: string; file_name?: string; mime_type?: string },
	download: typeof fetch = fetch,
) {
	const url = new URL(file.download_url);
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.port ||
		!/^([a-z0-9-]+\.)+oaiusercontent\.com$/.test(url.hostname)
	)
		throw Error();
	const filename = file.file_name ?? "document.pdf";
	if (
		!/\.pdf$/i.test(filename) ||
		(file.mime_type &&
			!["application/pdf", "application/octet-stream"].includes(
				file.mime_type.toLowerCase(),
			))
	)
		throw Error();
	const response = await download(url, {
		redirect: "error",
		credentials: "omit",
		signal: AbortSignal.timeout(30000),
	});
	if (response.status !== 200) throw Error();
	return { filename, content: await pdfBytes(response) };
}
type Grant = {
	tenant: string;
	ownerId: string;
	agentId: string;
	account: string;
	filename: string;
	sha256: string;
};
export function pdfUploads(repo: Repository, redis: Redis, key: string) {
	const { seal, open } = vault(key);
	const prefix = "mailbridge:pdf:";
	return {
		async prepare(grant: Grant) {
			const secret = token();
			const id = prefix + hash(secret);
			await redis.set(id, seal(grant, id), "EX", 120);
			return { token: secret, expiresIn: 120 };
		},
		async receive(req: Request, secret: string) {
			if (!/^[a-f0-9]{64}$/.test(secret)) throw Error();
			const id = prefix + hash(secret);
			const value = await redis.getdel(id);
			if (!value) throw Error();
			const { tenant, ownerId, agentId, account, filename, sha256 }: Grant =
				open(value, id);
			const content = await pdfBytes(req);
			if (createHash("sha256").update(content).digest("hex") !== sha256)
				throw Error();
			const agent = await repo.activeAgent(tenant, agentId);
			checkAccess(agent, "preparar_pdf", { conta: account });
			const [box] = await repo.authorizedMailboxes(tenant, agentId, account);
			if (
				!box ||
				box.id !== account ||
				!assignedMailbox(tenant, ownerId, agent, box)
			)
				throw Error();
			return stage(
				repo.attachments,
				scopeFor(tenant, ownerId, account),
				filename,
				"application/pdf",
				content,
				undefined,
				agentId,
			);
		},
	};
}
