import { createWriteStream } from 'node:fs';
import { lstat, mkdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';

type RequestApi = (
	path: string,
	body?: unknown,
	method?: string,
) => Promise<unknown>;
export const transferDir = join(homedir(), 'Personal Transfers');
export const transferName = z
	.string()
	.min(1)
	.max(240)
	.regex(/^[^<>:"/\\|?*\p{Cc}]+$/u)
	.refine(
		(name) =>
			!/[. ]$/.test(name) &&
			!/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name),
	);
const signed = z.object({ url: z.url() });

export async function download(api: RequestApi, id: string) {
	const { url } = signed.parse(
		await api(`/files/${id}/link?disposition=attachment`),
	);
	const response = await fetch(url, {
		redirect: 'error',
		signal: AbortSignal.timeout(600000),
	});
	if (!response.ok || !response.body)
		throw new Error(`Personal API download failed: ${response.status}`);
	await mkdir(transferDir, { recursive: true, mode: 0o700 });
	const name = `${crypto.randomUUID()}.download`;
	const path = join(transferDir, name);
	try {
		await pipeline(
			response.body,
			createWriteStream(path, { flags: 'wx', mode: 0o600 }),
		);
	} catch (error) {
		await rm(path, { force: true });
		throw error;
	}
	return { id, path, name };
}

const reservation = z.object({
	results: z.array(
		z.discriminatedUnion('status', [
			z.object({ status: z.literal('rejected'), error: z.string() }),
			z.object({
				status: z.literal('ready'),
				mode: z.enum(['single', 'multipart']),
				url: z.url().optional(),
				partCount: z.int().positive(),
				partSize: z.int().positive(),
			}),
		]),
	),
});
export async function upload(
	api: RequestApi,
	args: {
		localName: string;
		name: string;
		path: string | null;
		contentType: string;
		uploadedFromNotes: boolean;
	},
) {
	const path = join(transferDir, transferName.parse(args.localName));
	const stat = await lstat(path);
	if (!stat.isFile())
		throw new Error('Personal API upload requires a regular file');
	const data = Bun.file(path);
	const id = crypto.randomUUID();
	const { localName: _, ...metadata } = args;
	const [plan] = reservation.parse(
		await api('/files/uploads', {
			files: [{ ...metadata, id, size: stat.size }],
		}),
	).results;
	if (!plan || plan.status === 'rejected')
		throw new Error(`Personal API upload rejected: ${plan?.error}`);
	const parts = [];
	for (let n = 1; n <= plan.partCount; n++) {
		const url =
			plan.url ??
			z
				.object({ parts: z.array(signed) })
				.parse(await api(`/files/${id}/parts`, { partNumbers: [n] })).parts[0]
				?.url;
		if (!url) throw new Error('Personal API missing upload URL');
		const response = await fetch(url, {
			method: 'PUT',
			redirect: 'error',
			headers: { 'content-type': args.contentType },
			body: data.slice(
				(n - 1) * plan.partSize,
				Math.min(n * plan.partSize, stat.size),
			),
			signal: AbortSignal.timeout(600000),
		});
		if (!response.ok)
			throw new Error(
				`Personal API upload failed for ${id}: ${response.status}`,
			);
		if (plan.mode === 'multipart') {
			const etag = response.headers.get('etag');
			if (!etag) throw new Error('Personal API missing part ETag');
			parts.push({ partNumber: n, etag });
		}
	}
	return api(`/files/${id}/complete`, parts.length ? { parts } : {});
}
