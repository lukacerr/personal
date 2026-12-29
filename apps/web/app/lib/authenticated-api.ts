import type { App } from '@api';
import { treaty } from '@elysia/eden';
import { useAuthStore } from '@web/lib/auth-store';
import { createAuthenticatedFetch } from '@web/lib/authenticated-fetch';
import { env } from '@web/lib/env';
import { useStorageGuest } from '@web/lib/storage-guest';

// A folder link has nothing to refresh: when the server refuses it, the link
// is over, and the session of whoever opened it is none of its business.
const guestToken = () => useStorageGuest.getState().token;

const authenticatedFetch = createAuthenticatedFetch({
	fetcher: globalThis.fetch,
	getAccessToken: () => guestToken() ?? useAuthStore.getState().accessToken,
	refreshAccessToken: () =>
		guestToken()
			? Promise.resolve(null)
			: useAuthStore.getState().refreshSession(),
	onUnauthorized: () =>
		guestToken()
			? useStorageGuest.getState().reject()
			: useAuthStore.getState().clearSession(),
});

export const authenticatedApi = treaty<App>(env.VITE_API_URL, {
	fetcher: authenticatedFetch as typeof fetch,
	/**
	 * Eden's reviver runs over every string in every response and would turn
	 * anything date-shaped into a `Date` the contract never declared: Calendar's
	 * local `YYYY-MM-DD` days, or even a note titled `2026-01-01`. Timestamps
	 * here are epoch numbers by convention, so nothing legitimate loses out.
	 */
	parseDate: false,
});
