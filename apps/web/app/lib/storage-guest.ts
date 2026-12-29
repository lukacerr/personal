import { create } from 'zustand';

type StorageGuestState = {
	/** The folder link in use, when this page was opened from one. */
	token: string | null;
	/** Set once the server refused the link: revoked, expired or unknown. */
	rejected: boolean;
	enter: (token: string) => void;
	reject: () => void;
};

/**
 * A folder link standing in for a session. It lives in memory only — the
 * link itself is what someone keeps — and `authenticatedApi` sends it in place
 * of the access token, so the whole Storage screen works unchanged while the
 * server confines it to one folder.
 */
export const useStorageGuest = create<StorageGuestState>()((set) => ({
	token: null,
	rejected: false,
	enter: (token) => set({ token, rejected: false }),
	reject: () => set({ rejected: true }),
}));
