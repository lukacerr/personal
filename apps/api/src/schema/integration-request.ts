import {
	bigserial,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
} from 'drizzle-orm/pg-core';

// No FK to the token. Revocation must never remove history.
export const integrationRequest = pgTable('integration_request', {
	id: bigserial({ mode: 'number' }).primaryKey(),
	agent: text().notNull(),
	method: text().notNull(),
	path: text().notNull(),
	query: jsonb(),
	body: jsonb(),
	previous: jsonb(),
	status: integer(),
	result: jsonb(),
	startedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
	finishedAt: timestamp({ withTimezone: true }),
});
