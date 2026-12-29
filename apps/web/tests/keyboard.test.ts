import { isSubmitEnter } from '@web/lib/keyboard';
import { describe, expect, it } from 'vitest';

describe('isSubmitEnter', () => {
	it.each([
		{ key: 'Enter', shiftKey: false, touch: false, expected: true },
		{ key: 'Enter', shiftKey: true, touch: false, expected: false },
		// A soft keyboard has no Shift+Enter, so Enter has to stay a newline.
		{ key: 'Enter', shiftKey: false, touch: true, expected: false },
		{ key: 'a', shiftKey: false, touch: false, expected: false },
	])(
		'$key shift=$shiftKey touch=$touch → $expected',
		({ key, shiftKey, touch, expected }) => {
			expect(isSubmitEnter({ key, shiftKey }, touch)).toBe(expected);
		},
	);
});
