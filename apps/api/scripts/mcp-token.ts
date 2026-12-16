import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { grants, tokenDigest } from '@api/integration-access';
import { integrationToken } from '@api/schema/integration-token';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import { z } from 'zod';
import { assertLocalTarget, readDatabaseUrl } from './db-pull';
import {
	environment,
	profileDir,
	profileName,
	profilePath,
} from './mcp-profile';

const [action, mode, name, ...scopes] = z
	.tuple(
		[z.enum(['issue', 'revoke']), environment, profileName],
		z.enum(Object.keys(grants)),
	)
	.parse(
		Bun.argv[5] === 'all' && Bun.argv.length === 6
			? [...Bun.argv.slice(2, 5), ...Object.keys(grants)]
			: Bun.argv.slice(2),
	);
const file = mode === 'production' ? '.env.production' : '.env';
const url = readDatabaseUrl(
	await Bun.file(join(import.meta.dir, '..', file)).text(),
	file,
);
if (mode === 'local') assertLocalTarget(url);
else if (!url.hostname.endsWith('.neon.tech'))
	throw new Error('Expected a Neon production database');
if (mode === 'production') {
	url.searchParams.delete('sslmode');
	url.searchParams.delete('channel_binding');
}
const client = new Client({
	connectionString: url.href,
	...(mode === 'production'
		? { ssl: { rejectUnauthorized: true }, enableChannelBinding: true }
		: {}),
});
const path = profilePath(mode, name);
try {
	await client.connect();
	const db = drizzle(client, { casing: 'snake_case' });
	if (action === 'revoke') {
		await db.delete(integrationToken).where(eq(integrationToken.name, name));
		await rm(path, { force: true });
		console.info('Revoked', mode, name);
	} else {
		if (!scopes.length) throw new Error('Specify at least one scope');
		const token = `pmt_${randomBytes(32).toString('base64url')}`;
		const expiresAt = new Date(Date.now() + 90 * 86400000);
		await mkdir(profileDir, { recursive: true, mode: 0o700 });
		await writeFile(path, JSON.stringify({ token, scopes, expiresAt }), {
			mode: 0o600,
			flag: 'wx',
		});
		try {
			await db
				.insert(integrationToken)
				.values({ name, digest: tokenDigest(token), scopes, expiresAt });
		} catch (error) {
			await rm(path, { force: true });
			throw error;
		}
		console.info('Issued', mode, name, scopes, expiresAt.toISOString());
	}
} finally {
	await client.end();
}
