import { createHash } from 'node:crypto';
export const grants = {
	'calendar:read': ['GET /events', 'GET /events/settings'],
	'calendar:create': ['POST /events'],
	'calendar:write': [
		'PATCH /events/:id',
		'DELETE /events/:id',
		'PUT /events/:id/completions/:date',
		'DELETE /events/:id/completions/:date',
		'PUT /events/settings',
	],
	'finance:read': [
		'GET /payments',
		'GET /payments/:id',
		'GET /payments/rate',
		'GET /payments/settings',
	],
	'finance:write': [
		'POST /payments',
		'PATCH /payments/:id',
		'DELETE /payments/:id',
		'PUT /payments/settings',
	],
	'notes:read': [
		'GET /notes',
		'GET /notes/:id',
		'GET /notes/:id/mutations',
		'GET /notes/:id/mutations/:createdAt',
	],
	'notes:write': [
		'POST /notes/:id/mutations',
		'PATCH /notes/:id',
		'DELETE /notes/:id',
		'PATCH /notes/folders',
		'DELETE /notes/folders',
	],
	'storage:metadata': [
		'GET /files',
		'GET /files/:id',
		'GET /files/unreferenced',
	],
	'storage:download': ['GET /files/:id/link', 'POST /files/bulk/links'],
	'storage:write': [
		'POST /files/uploads',
		'POST /files/:id/parts',
		'POST /files/:id/complete',
		'PATCH /files/:id',
		'PATCH /files/bulk/move',
		'PATCH /files/folders',
		'DELETE /files/:id',
		'DELETE /files/folders',
		'POST /files/bulk/delete',
		'POST /files/reconcile',
	],
	'credentials:read': ['GET /credentials', 'GET /credentials/:id'],
	'credentials:write': [
		'POST /credentials',
		'PATCH /credentials/:id',
		'DELETE /credentials/:id',
	],
	'audit:read': ['GET /integration-requests', 'GET /integration-requests/:id'],
} as const;
export function tokenDigest(token: string) {
	return createHash('sha256').update(token).digest('hex');
}
export function permitted(scopes: string[], method: string, route: string) {
	const target = `${method} ${route.replace(/\/$/, '')}`;
	return Object.entries(grants).some(
		([scope, routes]) =>
			scopes.includes(scope) && routes.some((r) => r === target),
	);
}
