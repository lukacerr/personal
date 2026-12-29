import { Badge } from '@web/components/ui/badge';
import { Button } from '@web/components/ui/button';
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@web/components/ui/dialog';
import { Input } from '@web/components/ui/input';
import { Spinner } from '@web/components/ui/spinner';
import { grantStatus, validateFolderName } from '@web/lib/storage';
import {
	createGrant,
	grantUrl,
	listGrants,
	revokeGrant,
	type StorageGrant,
} from '@web/lib/storage-api';
import { CopyIcon, FolderIcon, Link2Icon, Link2OffIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';

const DAY_MS = 24 * 60 * 60 * 1000;
const DURATIONS = [1, 7, 30, 90] as const;

const expiryFormat = new Intl.DateTimeFormat(undefined, {
	dateStyle: 'medium',
	timeStyle: 'short',
});

/**
 * Folder links: someone holding one sees Storage confined to a single folder
 * named after the link, and can do everything there but publish. The link is
 * shown once, right after it is made; the server keeps only its digest.
 */
export function StorageLinks({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const nameId = useId();
	const daysId = useId();
	const [grants, setGrants] = useState<StorageGrant[]>();
	const [name, setName] = useState('');
	const [days, setDays] = useState('7');
	const [error, setError] = useState<string>();
	const [pending, setPending] = useState(false);
	const [revoking, setRevoking] = useState<string>();
	const [issued, setIssued] = useState<{ name: string; url: string }>();
	const linkRef = useRef<HTMLInputElement>(null);

	const load = useCallback(async () => {
		try {
			setGrants(await listGrants());
		} catch {
			toast.error('Folder links could not be loaded.');
		}
	}, []);

	useEffect(() => {
		if (!open) return;
		setIssued(undefined);
		setError(undefined);
		void load();
	}, [load, open]);

	const create = async (event: React.FormEvent) => {
		event.preventDefault();
		if (pending) return;
		const trimmed = name.trim();
		const nameError = validateFolderName(trimmed);
		const count = Number(days);
		if (nameError) return setError(nameError);
		if (!Number.isInteger(count) || count < 1 || count > 366)
			return setError('Choose between 1 and 366 days.');

		setPending(true);
		setError(undefined);
		try {
			const created = await createGrant(trimmed, Date.now() + count * DAY_MS);
			setIssued({ name: created.name, url: grantUrl(created.token) });
			setName('');
			await load();
		} catch {
			setError(
				navigator.onLine
					? 'The server rejected this link.'
					: 'Creating a link requires a connection.',
			);
		} finally {
			setPending(false);
		}
	};

	const copy = async () => {
		if (!issued) return;
		try {
			await navigator.clipboard.writeText(issued.url);
			toast.success('Link copied.');
		} catch {
			linkRef.current?.select();
			toast.error('Copy the selected link manually.');
		}
	};

	const revoke = async (grant: StorageGrant) => {
		setRevoking(grant.id);
		try {
			const revoked = await revokeGrant(grant.id);
			setGrants((current) =>
				current?.map((entry) => (entry.id === revoked.id ? revoked : entry)),
			);
			toast.success(`“${grant.name}” no longer opens.`);
		} catch {
			toast.error(`“${grant.name}” could not be revoked.`);
		} finally {
			setRevoking(undefined);
		}
	};

	const now = Date.now();

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Folder links</DialogTitle>
					<DialogDescription>
						Whoever opens one manages a single folder named after it — upload,
						rename, move, delete — and nothing else.
					</DialogDescription>
				</DialogHeader>

				{issued ? (
					<div className="flex flex-col gap-2 rounded-xl border bg-muted/40 p-4">
						<p className="font-medium text-sm">
							Link for “{issued.name}” — shown only now
						</p>
						<Input
							ref={linkRef}
							readOnly
							value={issued.url}
							aria-label={`Link for ${issued.name}`}
							className="font-mono text-xs"
							onFocus={(event) => event.currentTarget.select()}
						/>
						<Button variant="secondary" onClick={() => void copy()}>
							<CopyIcon data-icon="inline-start" />
							Copy link
						</Button>
					</div>
				) : null}

				<form className="flex flex-col gap-3" onSubmit={create}>
					<div className="flex flex-col gap-1.5">
						<label htmlFor={nameId} className="font-medium text-sm">
							Name and folder
						</label>
						<Input
							id={nameId}
							value={name}
							placeholder="Fotos viejas"
							maxLength={255}
							onChange={(event) => {
								setName(event.target.value);
								setError(undefined);
							}}
						/>
					</div>
					<div className="flex flex-col gap-1.5">
						<label htmlFor={daysId} className="font-medium text-sm">
							Expires in days
						</label>
						<div className="flex flex-wrap items-center gap-2">
							<Input
								id={daysId}
								inputMode="numeric"
								value={days}
								className="w-24"
								onChange={(event) => {
									setDays(event.target.value);
									setError(undefined);
								}}
							/>
							{DURATIONS.map((value) => (
								<Button
									key={value}
									type="button"
									size="sm"
									variant={days === String(value) ? 'secondary' : 'ghost'}
									onClick={() => setDays(String(value))}
								>
									{value}d
								</Button>
							))}
						</div>
					</div>
					{error ? (
						<p role="alert" className="text-destructive text-sm">
							{error}
						</p>
					) : null}
					<Button type="submit" disabled={pending} className="self-start">
						{pending ? (
							<Spinner data-icon="inline-start" />
						) : (
							<Link2Icon data-icon="inline-start" />
						)}
						Create link
					</Button>
				</form>

				<section aria-label="Existing links" className="flex flex-col gap-2">
					{grants === undefined ? (
						<p className="flex items-center gap-2 text-muted-foreground text-sm">
							<Spinner /> Loading links…
						</p>
					) : grants.length === 0 ? (
						<p className="text-muted-foreground text-sm">No links yet.</p>
					) : (
						<ul className="divide-y rounded-xl border">
							{grants.map((grant) => {
								const status = grantStatus(grant, now);
								return (
									<li
										key={grant.id}
										className="flex min-h-14 items-center gap-3 px-3 py-2"
									>
										<FolderIcon className="size-4 shrink-0 text-muted-foreground" />
										<div className="min-w-0 flex-1">
											<p className="truncate font-medium text-sm">
												{grant.name}
											</p>
											<p className="text-muted-foreground text-xs">
												{status === 'revoked'
													? `Revoked ${expiryFormat.format(grant.revokedAt ?? now)}`
													: `${status === 'active' ? 'Expires' : 'Expired'} ${expiryFormat.format(grant.expiresAt)}`}
											</p>
										</div>
										{status === 'active' ? (
											<Button
												size="sm"
												variant="outline"
												disabled={revoking === grant.id}
												onClick={() => void revoke(grant)}
												aria-label={`Revoke ${grant.name}`}
											>
												{revoking === grant.id ? (
													<Spinner data-icon="inline-start" />
												) : (
													<Link2OffIcon data-icon="inline-start" />
												)}
												Revoke
											</Button>
										) : (
											<Badge variant="secondary">{status}</Badge>
										)}
									</li>
								);
							})}
						</ul>
					)}
				</section>

				<DialogFooter>
					<DialogClose render={<Button variant="outline" />}>Close</DialogClose>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
