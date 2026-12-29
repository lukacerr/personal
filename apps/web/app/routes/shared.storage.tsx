import { StorageScreen } from '@web/components/storage/storage-screen';
import { Button } from '@web/components/ui/button';
import { Toaster } from '@web/components/ui/sonner';
import { Spinner } from '@web/components/ui/spinner';
import { TooltipProvider } from '@web/components/ui/tooltip';
import { readOwnGrant, StorageApiError } from '@web/lib/storage-api';
import { useStorageGuest } from '@web/lib/storage-guest';
import { FolderIcon, Link2OffIcon, RotateCwIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

export function meta() {
	return [
		{ title: 'Shared folder | Personal' },
		{ name: 'robots', content: 'noindex' },
	];
}

/**
 * Per tab, so a reload survives the screen rewriting the URL (which drops the
 * fragment) without the link outliving the tab it was opened in.
 */
const TOKEN_KEY = 'personal-storage-link';

function readToken() {
	const fromHash = window.location.hash.slice(1);
	if (fromHash.startsWith('psg_')) {
		sessionStorage.setItem(TOKEN_KEY, fromHash);
		return fromHash;
	}
	return sessionStorage.getItem(TOKEN_KEY);
}

type GuestState =
	| { status: 'loading' }
	| { status: 'ready'; name: string; path: string; expiresAt: number }
	| { status: 'unavailable' }
	| { status: 'failed' };

const expiryFormat = new Intl.DateTimeFormat(undefined, {
	dateStyle: 'medium',
	timeStyle: 'short',
});

function Message({
	title,
	description,
	onRetry,
	icon: Icon,
}: {
	title: string;
	description: string;
	onRetry?: () => void;
	icon: typeof Link2OffIcon;
}) {
	return (
		<div className="grid min-h-dvh place-items-center px-6 text-center">
			<div className="max-w-sm" role="status">
				<Icon className="mx-auto size-10 text-muted-foreground/50" />
				<h1 className="mt-5 font-heading font-semibold text-2xl tracking-tight">
					{title}
				</h1>
				<p className="mt-2 text-muted-foreground text-sm leading-6">
					{description}
				</p>
				{onRetry ? (
					<Button className="mt-5" onClick={onRetry}>
						<RotateCwIcon data-icon="inline-start" aria-hidden="true" />
						Try again
					</Button>
				) : null}
			</div>
		</div>
	);
}

export default function SharedStorage() {
	const [state, setState] = useState<GuestState>({ status: 'loading' });
	const [attempt, setAttempt] = useState(0);
	const rejected = useStorageGuest((guest) => guest.rejected);

	// biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is the retry trigger.
	useEffect(() => {
		const token = readToken();
		if (!token) {
			setState({ status: 'unavailable' });
			return;
		}
		useStorageGuest.getState().enter(token);
		let current = true;
		setState({ status: 'loading' });
		void readOwnGrant()
			.then((grant) => {
				if (current) setState({ status: 'ready', ...grant });
			})
			.catch((error: unknown) => {
				if (!current) return;
				setState(
					error instanceof StorageApiError && error.status < 500
						? { status: 'unavailable' }
						: { status: 'failed' },
				);
			});
		return () => {
			current = false;
		};
	}, [attempt]);

	if (rejected || state.status === 'unavailable')
		return (
			<Message
				icon={Link2OffIcon}
				title="This link no longer works"
				description="It may have expired or been revoked. Ask for a new one."
			/>
		);

	if (state.status === 'failed')
		return (
			<Message
				icon={RotateCwIcon}
				title="Could not open this folder"
				description="The server did not answer. Try again in a moment."
				onRetry={() => setAttempt((value) => value + 1)}
			/>
		);

	if (state.status === 'loading')
		return (
			<div className="grid min-h-dvh place-items-center">
				<div
					className="flex items-center gap-2 text-muted-foreground text-sm"
					role="status"
				>
					<Spinner /> Opening folder…
				</div>
			</div>
		);

	return (
		<TooltipProvider>
			<div className="flex min-h-dvh flex-col bg-background">
				<header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur sm:px-6">
					<FolderIcon className="size-5 shrink-0 text-muted-foreground" />
					<div className="min-w-0 flex-1">
						<h1 className="truncate font-heading font-semibold">
							{state.name}
						</h1>
						<p className="truncate text-muted-foreground text-xs">
							Shared folder · until {expiryFormat.format(state.expiresAt)}
						</p>
					</div>
				</header>
				<main className="flex min-h-0 flex-1 flex-col">
					<StorageScreen root={state.path} guest />
				</main>
			</div>
			<Toaster position="bottom-right" />
		</TooltipProvider>
	);
}
