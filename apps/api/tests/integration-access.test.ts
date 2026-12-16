import { expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { createAuthPlugin } from '@api/auth';
import { db } from '@api/env';
import { app } from '@api/index';
import { permitted, tokenDigest } from '@api/integration-access';
import { beginIntegration, finishIntegration } from '@api/integration-audit';
import { event, integrationRequest, integrationToken } from '@api/schema';
import { eq } from 'drizzle-orm';
import Elysia from 'elysia';
import { HttpError } from 'elysia-logger';

const production = new Elysia()
	.onRequest(async ({ request }) => {
		await beginIntegration(request);
	})
	.onAfterHandle(async ({ request }) => {
		await finishIntegration(request, 200);
	})
	.onError(({ error, set }) => {
		if (error instanceof HttpError) {
			set.status = error.status;
			return error.toJSON();
		}
	})
	.use(createAuthPlugin('production'))
	.get('/events', () => true)
	.post('/events', () => true);

it('enforces read, create, expiry and immediate revocation independently of web sessions', async () => {
	const name = crypto.randomUUID();
	const token = `pmt_${randomBytes(32).toString('base64url')}`;
	const check = async (method: string, value = token) =>
		(
			await production.handle(
				new Request('http://localhost/events', {
					method,
					headers: { authorization: `Bearer ${value}` },
				}),
			)
		).status;
	const where = eq(integrationToken.name, name);
	await db.insert(integrationToken).values({
		name,
		digest: tokenDigest(token),
		scopes: ['calendar:read'],
		expiresAt: new Date(Date.now() + 60000),
	});
	try {
		expect(await check('GET')).toBe(200);
		expect(await check('POST')).toBe(403);
		expect(await check('GET', 'pmt_bad')).toBe(401);
		await db
			.update(integrationToken)
			.set({ scopes: ['calendar:create'] })
			.where(where);
		expect(await check('POST')).toBe(200);
		expect(await check('GET')).toBe(403);
		await db
			.update(integrationToken)
			.set({ expiresAt: new Date(0) })
			.where(where);
		expect(await check('POST')).toBe(401);
	} finally {
		await db.delete(integrationToken).where(where);
		await db
			.delete(integrationRequest)
			.where(eq(integrationRequest.agent, name));
	}
	expect(await check('GET')).toBe(401);
});

it('matches registered route templates and refuses secrets and unsupported operations without their scope', async () => {
	const name = crypto.randomUUID();
	const token = `pmt_${randomBytes(32).toString('base64url')}`;
	const scopes = ['calendar:read', 'notes:read', 'storage:metadata'];
	await db.insert(integrationToken).values({
		name,
		digest: tokenDigest(token),
		scopes,
		expiresAt: new Date(Date.now() + 60000),
	});
	try {
		const get = async (path: string) =>
			(
				await app.handle(
					new Request(`http://localhost${path}`, {
						headers: { authorization: `Bearer ${token}` },
					}),
				)
			).status;
		expect(await get(`/notes/${crypto.randomUUID()}`)).toBe(404);
		for (const path of [
			'/credentials',
			`/files/${crypto.randomUUID()}/link`,
			'/integration-requests',
		]) {
			expect(await get(path)).toBe(403);
		}
		for (const [verb, path] of [
			['DELETE', '/events/:id'],
			['POST', '/payments'],
			['GET', '/future'],
		] as const)
			expect(permitted(scopes, verb, path)).toBe(false);
	} finally {
		await db.delete(integrationToken).where(eq(integrationToken.name, name));
		await db
			.delete(integrationRequest)
			.where(eq(integrationRequest.agent, name));
	}
});
it('audits accepted and rejected calls, captures the prior record and omits authorization and credential secrets', async () => {
	const name = crypto.randomUUID();
	const token = `pmt_${randomBytes(32).toString('base64url')}`;
	const id = crypto.randomUUID();
	const secret = crypto.randomUUID();
	const scopes = [
		'calendar:create',
		'calendar:write',
		'credentials:write',
		'audit:read',
	];
	await db.insert(integrationToken).values({
		name,
		digest: tokenDigest(token),
		scopes,
		expiresAt: new Date(Date.now() + 60000),
	});
	const call = async (method: string, path: string, body?: unknown) =>
		app.handle(
			new Request(`http://localhost${path}`, {
				method,
				headers: {
					authorization: `Bearer ${token}`,
					'content-type': 'application/json',
					'x-personal-tool': 'test_tool',
				},
				body: body ? JSON.stringify(body) : undefined,
			}),
		);
	try {
		const created = await call('POST', '/events', { id, title: 'before' });
		expect(created.status).toBe(201);
		const patch = await call('PATCH', `/events/${id}`, {
			title: 'after',
			updatedAt: Date.now() + 50,
		});
		expect(patch.status).toBe(200);
		const detail = await call(
			'GET',
			`/integration-requests/${patch.headers.get('x-personal-request')}`,
		);
		expect(await detail.json()).toMatchObject({
			agent: name,
			method: 'PATCH',
			status: 200,
			previous: { event: { id, title: 'before' } },
			body: { title: 'after' },
			result: { id },
			query: { tool: 'test_tool' },
		});
		expect(
			(await call('POST', '/credentials', { title: 'private', value: secret }))
				.status,
		).toBe(422);
		expect((await call('POST', '/events', { title: '' })).status).toBe(422);
		expect((await call('GET', '/payments')).status).toBe(403);
		const history = await call(
			'GET',
			`/integration-requests?agent=${name}&writes=true`,
		);
		expect(await history.json()).toMatchObject({
			items: [
				expect.anything(),
				expect.anything(),
				expect.anything(),
				expect.anything(),
			],
			nextBefore: null,
		});
		const rows = await db
			.select()
			.from(integrationRequest)
			.where(eq(integrationRequest.agent, name))
			.orderBy(integrationRequest.id);
		expect(rows.map((r) => r.status)).toEqual([
			201, 200, 200, 422, 422, 403, 200,
		]);
		expect(JSON.stringify(rows)).not.toContain(token);
		expect(JSON.stringify(rows)).not.toContain(secret);
	} finally {
		await db.delete(event).where(eq(event.id, id));
		await db.delete(integrationToken).where(eq(integrationToken.name, name));
		await db
			.delete(integrationRequest)
			.where(eq(integrationRequest.agent, name));
	}
});
