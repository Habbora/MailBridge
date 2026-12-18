import type { AttachmentStore } from "../../packages/db/attachments";
import { createHash, randomUUID } from "node:crypto";
import { checkAccess, virtualKey } from "./agent-access";
import type { Agent, AttachmentInfo } from "../../packages/core/models";

const MiB = 1024 ** 2;
type Source = { agent: string; pasta: string; virtual?: string };
export const scopeFor = (tenant: string, user: string, box: string) =>
	JSON.stringify([tenant, user, box]);
const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
export async function stage(
	store: AttachmentStore,
	scope: string,
	filename: string,
	contentType: string,
	content: Buffer,
	source?: Source,
	agentId?: string,
) {
	if (
		!filename ||
		filename.length > 180 ||
		/[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]/.test(filename) ||
		!/^[\w.+-]+\/[\w.+-]+$/.test(contentType) ||
		contentType.length > 120 ||
		!content.length ||
		content.length > 16 * MiB
	)
		throw Error();
	const info = {
		id: randomUUID(),
		filename,
		contentType,
		size: content.length,
		sha256: digest(content),
		expires: Date.now() + 1800000,
	};
	await store.put(scope, { info, source, agentId }, content);
	return { ...info };
}
async function metadata(
	store: AttachmentStore,
	scope: string,
	id: string,
	agent?: Agent,
) {
	const f = await store.metadata(scope, id);
	if (f.info.id !== id || f.info.expires <= Date.now()) throw Error();
	if (agent && f.agentId && agent.id !== f.agentId) throw Error();
	if (agent && f.source) {
		const conta = JSON.parse(scope)[2];
		if (
			agent.id !== f.source.agent ||
			virtualKey(agent, conta) !== f.source.virtual
		)
			throw Error();
		checkAccess(
			agent,
			"baixar",
			{ conta, pasta: f.source.pasta },
			agent.especiais?.[conta],
		);
	}
	return f;
}
export async function snapshot(
	store: AttachmentStore,
	scope: string,
	ids: string[] | undefined,
	agent: Agent,
) {
	if (!ids?.length) return {};
	const filesInfo = await Promise.all(
		ids.map(async (id) => (await metadata(store, scope, id, agent)).info),
	);
	if (filesInfo.reduce((n, f) => n + f.size, 0) > 16 * MiB) throw Error();
	return { filesInfo };
}
export async function lookup(
	store: AttachmentStore,
	scope: string,
	id: string,
	agent?: Agent,
) {
	const { info } = await metadata(store, scope, id, agent);
	const content = await store.content(scope, id);
	if (
		content.length !== info.size ||
		digest(content) !== info.sha256 ||
		info.expires <= Date.now()
	)
		throw Error();
	return { info, content };
}
export async function resolveFiles(
	store: AttachmentStore,
	scope: string,
	infos: AttachmentInfo[] | undefined,
	agent: Agent,
) {
	if (!infos?.length) return;
	const result: { filename: string; contentType: string; content: Buffer }[] =
		[];
	for (const info of infos) {
		const { info: original, content } = await lookup(
			store,
			scope,
			info.id,
			agent,
		);
		if (
			(Object.keys(original) as (keyof AttachmentInfo)[]).some(
				(k) => original[k] !== info[k],
			)
		)
			throw Error();
		result.push({
			filename: original.filename,
			contentType: original.contentType,
			content,
		});
	}
	return result;
}
