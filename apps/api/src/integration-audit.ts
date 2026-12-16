import { calendarSettingsStore } from '@api/calendar-settings';
import { db } from '@api/env';
import { financeSettingsStore } from '@api/finance-settings';
import { inFolder } from '@api/folder-paths';
import { permitted, tokenDigest } from '@api/integration-access';
import {
	credential,
	event,
	eventCompletion,
	file,
	integrationToken,
	integrationRequest as log,
	note,
	payment,
} from '@api/schema';
import { and, eq, gt, inArray } from 'drizzle-orm';
import { ElysiaCustomStatusResponse } from 'elysia';
import { HttpError } from 'elysia-logger';
import { z } from 'zod';

const pending = new WeakMap<Request, { id: number; scopes: string[] }>();
const record = z.record(z.string(), z.unknown());
const object = (value: unknown) => record.safeParse(value).data ?? {};

// Reserve before parsing so rejected payloads also leave an entry. No headers,
// free-form query strings, response bodies or signed URLs enter the log.
export async function beginIntegration(request: Request) {
	const authorization = request.headers.get('authorization');
	if (!authorization?.startsWith('Bearer pmt_')) return;
	if (pending.has(request)) return;
	const token = authorization.slice(7);
	if (!/^pmt_[A-Za-z0-9_-]{43}$/.test(token))
		throw new HttpError(401, 'INVALID_TOKEN');
	const [access] = await db
		.select({ scopes: integrationToken.scopes, name: integrationToken.name })
		.from(integrationToken)
		.where(
			and(
				eq(integrationToken.digest, tokenDigest(token)),
				gt(integrationToken.expiresAt, new Date()),
			),
		)
		.limit(1);
	if (!access) throw new HttpError(401, 'INVALID_TOKEN');
	const url = new URL(request.url);
	const query = Object.fromEntries(
		[...url.searchParams].filter(([key]) =>
			[
				'before',
				'limit',
				'disposition',
				'agent',
				'writes',
				'method',
				'system',
			].includes(key),
		),
	);
	const tool = request.headers.get('x-personal-tool');
	if (tool && /^[a-z_]{1,64}$/.test(tool)) query.tool = tool;
	const [entry] = await db
		.insert(log)
		.values({
			agent: access.name,
			method: request.method,
			path: url.pathname,
			query,
		})
		.returning({ id: log.id });
	if (!entry) throw new HttpError(503, 'AUDIT_UNAVAILABLE');
	pending.set(request, { id: entry.id, scopes: access.scopes });
	return entry.id;
}

async function snapshot(
	route: string,
	path: string,
	body: Record<string, unknown>,
) {
	const id = z.uuid().safeParse(path.split('/')[2] || body.id).data;
	const folder = z.string().safeParse(body.from ?? body.path).data;
	if (route === '/events/settings') return calendarSettingsStore.read();
	if (route === '/payments/settings') return financeSettingsStore.read();
	if (
		route === '/events/' ||
		route === '/events' ||
		route.startsWith('/events/:id')
	) {
		if (!id) return null;
		const [events, completions] = await db.batch([
			db.select().from(event).where(eq(event.id, id)),
			db.select().from(eventCompletion).where(eq(eventCompletion.eventId, id)),
		]);
		return { event: events[0] ?? null, completions };
	}
	if (route === '/payments/:id' && id)
		return (
			(await db.select().from(payment).where(eq(payment.id, id)))[0] ?? null
		);
	if (route === '/credentials/:id' && id)
		return (
			(
				await db
					.select({ id: credential.id, title: credential.title })
					.from(credential)
					.where(eq(credential.id, id))
			)[0] ?? null
		);
	if (route === '/notes/folders' && folder)
		return db.select().from(note).where(inFolder(note.path, folder));
	if (route.startsWith('/notes/:id') && id)
		return (await db.select().from(note).where(eq(note.id, id)))[0] ?? null;
	if (route === '/files/folders' && folder)
		return db.select().from(file).where(inFolder(file.path, folder));
	if (route === '/files/:id' && id)
		return (await db.select().from(file).where(eq(file.id, id)))[0] ?? null;
	if (route === '/files/bulk/move' || route === '/files/bulk/delete')
		return db
			.select()
			.from(file)
			.where(inArray(file.id, z.array(z.uuid()).parse(body.ids)));
	if (route === '/files/reconcile') return db.select().from(file);
	return null;
}

export async function authorizeIntegration(
	request: Request,
	route: string,
	input: unknown,
) {
	const access = pending.get(request);
	if (!access) throw new HttpError(401, 'INVALID_TOKEN');
	if (!permitted(access.scopes, request.method, route))
		throw new HttpError(403, 'INSUFFICIENT_SCOPE');
	if (request.method === 'GET') return;
	const fields = object(input);
	const body = route.startsWith('/credentials')
		? { title: fields.title, valueChanged: fields.value !== undefined }
		: fields;
	const previous = await snapshot(route, new URL(request.url).pathname, fields);
	// A snapshot failure stops the handler before it can mutate anything.
	await db.update(log).set({ body, previous }).where(eq(log.id, access.id));
}

export async function finishIntegration(
	request: Request,
	status: number,
	value?: unknown,
) {
	const access = pending.get(request);
	if (!access) return;
	const custom = value instanceof ElysiaCustomStatusResponse;
	const response = object(custom ? value.response : value);
	const result = {
		id: response.id,
		updatedAt: response.updatedAt,
		createdAt: response.createdAt,
		error: response.error,
		deleted: response.deleted,
		updated: response.updated,
		failed: response.failed,
		deletedRows: response.deletedRows,
		deletedObjects: response.deletedObjects,
		abortedUploads: response.abortedUploads,
	};
	try {
		await db
			.update(log)
			.set({
				status: custom ? value.code : status,
				result,
				finishedAt: new Date(),
			})
			.where(eq(log.id, access.id));
	} catch {
		// A completed write must not be retried because bookkeeping failed.
		console.error('Integration audit outcome unavailable', access.id);
	} finally {
		pending.delete(request);
	}
}
