/**
 * Whether the key that was pressed already belongs to whatever holds focus.
 *
 * Every shortcut the app claims is a key some editor or input claims too, so
 * this is the one condition they all share. It asks about the editable target
 * and not about the selection: with a collapsed caret an editor still applies
 * the key to whatever gets typed next, which is the common case a selection
 * check misses.
 */
export function isEditableTarget(target: EventTarget | null) {
	if (!(target instanceof HTMLElement)) return false;
	return (
		target.isContentEditable ||
		target.tagName === 'INPUT' ||
		target.tagName === 'TEXTAREA'
	);
}

/** Whether the primary input is a finger, i.e. text arrives by soft keyboard. */
export function isTouchPrimary() {
	return (
		typeof window !== 'undefined' &&
		window.matchMedia?.('(pointer: coarse)').matches === true
	);
}

/**
 * Whether Enter in a multi-line field commits instead of breaking the line.
 * Soft keyboards have no Shift+Enter, so on touch Enter stays a newline and
 * the field commits through an explicit button or blur instead.
 */
export function isSubmitEnter(
	event: Pick<KeyboardEvent, 'key' | 'shiftKey'>,
	touch = isTouchPrimary(),
) {
	return event.key === 'Enter' && !event.shiftKey && !touch;
}

/** The fields every shortcut predicate reads, so a test can hand over a literal. */
export type ShortcutEvent = Pick<
	KeyboardEvent,
	'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'repeat' | 'shiftKey' | 'target'
>;

/**
 * A screen shortcut on a bare letter, deliberately unmodified: the modified
 * forms belong to the browser (Ctrl+A selects all, Ctrl+C copies, Ctrl+R
 * reloads), and a bare letter costs nothing outside a text field, which is
 * exactly what the editable check excludes. Each screen names its own letters
 * with a predicate that delegates here, so the shared conditions live once.
 */
export function isBareLetterShortcut(event: ShortcutEvent, letter: string) {
	return (
		!event.ctrlKey &&
		!event.metaKey &&
		!event.altKey &&
		!event.repeat &&
		!isEditableTarget(event.target) &&
		event.key.toLowerCase() === letter
	);
}
