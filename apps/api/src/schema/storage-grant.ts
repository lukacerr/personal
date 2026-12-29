import { pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

/**
 * A link that opens Storage to someone else, confined to one folder.
 *
 * Only the SHA-256 of the token is kept: the link is shown once when it is
 * created, and a leaked table cannot be turned back into working links.
 * Revoking stamps `revokedAt` rather than deleting, so the list can still say
 * which links existed and when they were cut off. Names are not unique: a new
 * link for the same folder is how a lost or expired one is replaced.
 */
export const storageGrant = pgTable('storage_grant', {
	id: uuid().primaryKey(),
	name: varchar({ length: 255 }).notNull(),
	/** The one folder the link can touch, fixed when the link is created. */
	path: varchar({ length: 1024 }).notNull(),
	digest: varchar({ length: 64 }).notNull().unique(),
	expiresAt: timestamp({ withTimezone: true }).notNull(),
	revokedAt: timestamp({ withTimezone: true }),
	createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
});
