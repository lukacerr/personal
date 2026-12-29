import { afterEach, describe, expect, it } from 'bun:test';
import { cache, db, storage } from '@api/env';
import { objectKey } from '@api/files-storage';
import { file, storageGrant } from '@api/schema';
import { randomUUIDv7 } from 'bun';
import { eq, inArray } from 'drizzle-orm';
import { request } from './helpers';

const grantIds = new Set<string>();
const fileIds = new Set<string>();
const FOLDER = `Grant ${randomUUIDv7().slice(-8)}`;

afterEach(async () => {
	const grants = [...grantIds];
	grantIds.clear();
	if (grants.length > 0)
		await db.delete(storageGrant).where(inArray(storageGrant.id, grants));
	const ids = [...fileIds];
	fileIds.clear();
	if (ids.length > 0) {
		await db.delete(file).where(inArray(file.id, ids));
		await Promise.all(
			ids.map((id) => storage.delete(objectKey(id)).catch(() => undefined)),
		);
	}
	const keys = await cache.keys('storage:name:*');
	if (keys.length > 0) await cache.del(...keys);
});

function call(path: string, method = 'GET', token?: string, body?: unknown) {
	const headers: Record<string, string> = {};
	if (token) headers.authorization = `Bearer ${token}`;
	if (body !== undefined) headers['content-type'] = 'application/json';
	return request(path, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

async function createGrant(name = FOLDER, expiresAt = Date.now() + 60_000) {
	const response = await call('/files/grants', 'POST', undefined, {
		name,
		expiresAt,
	});
	const created = (await response.json()) as {
		id: string;
		path: string;
		token: string;
	};
	if (response.status === 201) grantIds.add(created.id);
	return { response, ...created };
}

async function seedFile(path: string | null, name = 'photo.jpg') {
	const id = randomUUIDv7();
	fileIds.add(id);
	await db
		.insert(file)
		.values({ id, name, path, contentType: 'image/jpeg', size: 3 });
	await storage.write(objectKey(id), 'abc');
	return id;
}

describe('Storage folder links', () => {
	it('issues a token once and confines the link to a folder named after it', async () => {
		const grant = await createGrant();
		expect(grant.response.status).toBe(201);
		expect(grant.path).toBe(FOLDER);
		expect(grant.token).toStartWith('psg_');

		const listed = (await (await call('/files/grants')).json()) as Array<
			Record<string, unknown>
		>;
		const row = listed.find((entry) => entry.id === grant.id);
		expect(row).toBeDefined();
		expect(row).not.toHaveProperty('token');
		expect(row).not.toHaveProperty('digest');

		const self = await call('/files/grant', 'GET', grant.token);
		expect(await self.json()).toMatchObject({ name: FOLDER, path: FOLDER });
	});

	it('rejects an expiry in the past', async () => {
		const grant = await createGrant(FOLDER, Date.now() - 1000);
		expect(grant.response.status).toBe(422);
	});

	it('shows and serves only what lives inside the folder', async () => {
		const grant = await createGrant();
		const inside = await seedFile(`${FOLDER}/2001`);
		const outside = await seedFile('private');

		const listed = (await (
			await call('/files', 'GET', grant.token)
		).json()) as Array<{ id: string }>;
		const ids = listed.map((entry) => entry.id);
		expect(ids).toContain(inside);
		expect(ids).not.toContain(outside);

		expect((await call(`/files/${outside}`, 'GET', grant.token)).status).toBe(
			404,
		);
		expect(
			(await call(`/files/${outside}/link`, 'GET', grant.token)).status,
		).toBe(404);
		expect(
			(await call(`/files/${inside}/link`, 'GET', grant.token)).status,
		).toBe(200);
	});

	it('refuses writes that would reach outside the folder', async () => {
		const grant = await createGrant();
		const inside = await seedFile(FOLDER);
		const outside = await seedFile('private', 'keep.jpg');

		const cases: Array<[string, string, unknown]> = [
			[
				'/files/uploads',
				'POST',
				{
					files: [
						{
							id: randomUUIDv7(),
							name: 'x.txt',
							path: 'private',
							contentType: 'text/plain',
							size: 1,
						},
					],
				},
			],
			[
				`/files/${inside}`,
				'PATCH',
				{ name: 'a.jpg', path: null, isPublic: false },
			],
			['/files/bulk/move', 'PATCH', { ids: [inside], path: 'private' }],
			['/files/folders', 'PATCH', { from: FOLDER, to: `${FOLDER} 2` }],
			['/files/folders', 'DELETE', { path: 'private' }],
		];
		for (const [path, method, body] of cases)
			expect((await call(path, method, grant.token, body)).status).toBe(403);

		await call(`/files/${outside}`, 'DELETE', grant.token);
		await call('/files/bulk/delete', 'POST', grant.token, { ids: [outside] });
		expect(await db.$count(file, eq(file.id, outside))).toBe(1);
	});

	it('renames inside the folder but never publishes', async () => {
		const grant = await createGrant();
		const inside = await seedFile(FOLDER);

		const response = await call(`/files/${inside}`, 'PATCH', grant.token, {
			name: 'renamed.jpg',
			path: `${FOLDER}/sub`,
			isPublic: true,
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			name: 'renamed.jpg',
			path: `${FOLDER}/sub`,
			isPublic: false,
		});
	});

	it('cannot reach other systems or owner-only Storage routes', async () => {
		const grant = await createGrant();
		for (const path of [
			'/notes',
			'/events',
			'/files/grants',
			'/files/unreferenced',
		])
			expect((await call(path, 'GET', grant.token)).status).toBe(403);
		expect((await call('/files/reconcile', 'POST', grant.token)).status).toBe(
			403,
		);
	});

	it('stops working the moment it is revoked or expires', async () => {
		const grant = await createGrant();
		expect((await call('/files', 'GET', grant.token)).status).toBe(200);

		expect((await call(`/files/grants/${grant.id}`, 'DELETE')).status).toBe(
			200,
		);
		expect((await call('/files', 'GET', grant.token)).status).toBe(401);

		const expiring = await createGrant();
		await db
			.update(storageGrant)
			.set({ expiresAt: new Date(Date.now() - 1000) })
			.where(eq(storageGrant.id, expiring.id));
		expect((await call('/files', 'GET', expiring.token)).status).toBe(401);
	});
});
