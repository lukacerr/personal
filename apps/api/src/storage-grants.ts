import { db } from '@api/env';
import { tokenDigest } from '@api/integration-access';
import { storageGrant } from '@api/schema';
import { and, eq, gt, isNull } from 'drizzle-orm';

/** The prefix that tells a Storage link apart from a session or an integration. */
export const GRANT_TOKEN_PREFIX = 'psg_';

/**
 * Everything a link may call, by method and route template. Anything else —
 * another system, the grant management itself, reconcile, the Notes view — is
 * refused before a handler runs. The handlers still confine every path and id
 * to the link's folder: this list says which doors exist, not where they lead.
 */
const GUEST_ROUTES = new Set([
	'GET /files',
	'GET /files/grant',
	'GET /files/:id',
	'GET /files/:id/link',
	'POST /files/bulk/links',
	'POST /files/uploads',
	'POST /files/:id/parts',
	'POST /files/:id/complete',
	'PATCH /files/:id',
	'PATCH /files/bulk/move',
	'PATCH /files/folders',
	'DELETE /files/:id',
	'DELETE /files/folders',
	'POST /files/bulk/delete',
]);

export function guestMayCall(method: string, route: string) {
	return GUEST_ROUTES.has(`${method} ${route.replace(/\/$/, '')}`);
}

export function issueGrantToken() {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	const token = `${GRANT_TOKEN_PREFIX}${Buffer.from(bytes).toString('base64url')}`;
	return { token, digest: tokenDigest(token) };
}

export type StorageScope = { grantId: string; path: string };

/** The live grant behind a token, or nothing for revoked, expired or unknown. */
export async function resolveGrant(
	token: string,
): Promise<StorageScope | undefined> {
	const [grant] = await db
		.select({ grantId: storageGrant.id, path: storageGrant.path })
		.from(storageGrant)
		.where(
			and(
				eq(storageGrant.digest, tokenDigest(token)),
				isNull(storageGrant.revokedAt),
				gt(storageGrant.expiresAt, new Date()),
			),
		)
		.limit(1);
	return grant;
}

/**
 * Whether a path sits in the scope's folder, matching the case-insensitive
 * comparison `inFolder` and the unique index use. No scope is the owner.
 */
export function inScope(scope: StorageScope | null, path: string | null) {
	if (!scope) return true;
	if (path === null) return false;
	const folder = scope.path.toLowerCase();
	const candidate = path.toLowerCase();
	return candidate === folder || candidate.startsWith(`${folder}/`);
}
