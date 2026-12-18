import { createHash, randomUUID } from "node:crypto";
import { checkAccess, virtualKey } from "./agent-access";
import type { Agent, AttachmentInfo } from "../../packages/core/models";

const MiB = 1024 ** 2;
type Source = { agent: string; pasta: string; virtual?: string };
const files = new Map<
	string,
	{ scope: string; info: AttachmentInfo; content: Buffer; source?: Source }
>();
function sweep() {
	let size = 0;
	for (const [id, f] of files) {
		if (f.info.expires <= Date.now()) files.delete(id);
		else size += f.content.length;
	}
	return size;
}
setInterval(sweep, 60000).unref();
export const scopeFor = (tenant: string, user: string, box: string) =>
	JSON.stringify([tenant, user, box]);
const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
export function stage(
	scope: string,
	filename: string,
	contentType: string,
	content: Buffer,
	source?: Source,
) {
	if (
		!filename ||
		filename.length > 180 ||
		/[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]/.test(filename) ||
		!/^[\w.+-]+\/[\w.+-]+$/.test(contentType) ||
		contentType.length > 120 ||
		!content.length ||
		content.length > 16 * MiB ||
		sweep() + content.length > 128 * MiB ||
		files.size >= 1000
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
	files.set(info.id, { scope, info, content, source });
	return { ...info };
}
export function lookup(scope: string, id: string, agent?: Agent) {
	const f = files.get(id);
	if (!f || f.scope !== scope || f.info.expires <= Date.now()) throw Error();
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
export function snapshot(
	scope: string,
	ids: string[] | undefined,
	agent: Agent,
) {
	if (!ids?.length) return {};
	const filesInfo = ids.map((id) => ({ ...lookup(scope, id, agent).info }));
	if (filesInfo.reduce((n, f) => n + f.size, 0) > 16 * MiB) throw Error();
	return { filesInfo };
}
export function resolveFiles(
	scope: string,
	infos: AttachmentInfo[] | undefined,
	agent: Agent,
) {
	return infos?.map((info) => {
		const { info: original, content } = lookup(scope, info.id, agent);
		if (
			(Object.keys(original) as (keyof AttachmentInfo)[]).some(
				(k) => original[k] !== info[k],
			) ||
			digest(content) !== info.sha256
		)
			throw Error();
		return {
			filename: original.filename,
			contentType: original.contentType,
			content,
		};
	});
}
