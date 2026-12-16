import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const integrationToken = pgTable('integration_token', {
	name: text().primaryKey(),
	digest: text().notNull().unique(),
	scopes: text().array().notNull(),
	expiresAt: timestamp({ withTimezone: true }).notNull(),
});
