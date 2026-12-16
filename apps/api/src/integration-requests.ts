import { authPlugin } from '@api/auth';
import { db } from '@api/env';
import { integrationRequest as log } from '@api/schema';
import { and, desc, eq, lt, ne, sql } from 'drizzle-orm';
import Elysia, { status } from 'elysia';
import { z } from 'zod';

const cursor = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const summary = {
	id: log.id,
	agent: log.agent,
	method: log.method,
	path: log.path,
	status: log.status,
	startedAt: log.startedAt,
	finishedAt: log.finishedAt,
	result: log.result,
};
export const integrationRequestsRouter = new Elysia({
	prefix: '/integration-requests',
})
	.use(authPlugin)
	.get(
		'/',
		async ({ query }) => {
			const rows = await db
				.select(summary)
				.from(log)
				.where(
					and(
						query.before ? lt(log.id, query.before) : undefined,
						query.agent ? eq(log.agent, query.agent) : undefined,
						query.writes === 'true' ? ne(log.method, 'GET') : undefined,
						query.system
							? sql`split_part(${log.path}, '/', 2) = ${query.system}`
							: undefined,
					),
				)
				.orderBy(desc(log.id))
				.limit(query.limit + 1);
			const items = rows.slice(0, query.limit);
			return {
				items,
				nextBefore: rows.length > items.length ? items.at(-1)?.id : null,
			};
		},
		{
			query: z.object({
				before: cursor.optional(),
				limit: z.coerce.number().int().min(1).max(50).default(15),
				agent: z.string().max(40).optional(),
				writes: z.enum(['true', 'false']).optional(),
				system: z
					.enum([
						'events',
						'payments',
						'notes',
						'files',
						'credentials',
						'integration-requests',
					])
					.optional(),
			}),
		},
	)
	.get(
		'/:id',
		async ({ params }) => {
			const [entry] = await db.select().from(log).where(eq(log.id, params.id));
			return entry ?? status(404, { error: 'REQUEST_NOT_FOUND' });
		},
		{ params: z.object({ id: cursor }) },
	);
