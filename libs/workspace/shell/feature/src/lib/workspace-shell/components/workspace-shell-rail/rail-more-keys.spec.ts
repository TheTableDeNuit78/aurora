import { moreEntries, moreEntryTarget, moveMoreFocus } from './rail-more-keys';

/**
 * 4-23 — the arrows inside « ⋯ » (the old Aurora's D602, `lienVise`): ↓ on
 * the button of an open panel goes to the first entry; on an entry, ↓ ↑
 * Home End move without leaving the list.
 */
describe('moreEntryTarget', () => {
    it.each([
        // [key, here, on the button, count, expected]
        ['ArrowDown', -1, true, 3, 0],
        ['ArrowUp', -1, true, 3, null],
        ['Home', -1, true, 3, null],
        ['End', -1, true, 3, null],
        ['ArrowDown', 0, false, 3, 1],
        ['ArrowDown', 2, false, 3, 2],
        ['ArrowUp', 2, false, 3, 1],
        ['ArrowUp', 0, false, 3, 0],
        ['Home', 2, false, 3, 0],
        ['End', 0, false, 3, 2],
        ['Enter', 1, false, 3, null],
        ['ArrowRight', 1, false, 3, null],
        ['Tab', 1, false, 3, null],
        ['ArrowDown', -1, false, 3, null],
        ['ArrowDown', -1, true, 0, null],
        ['ArrowDown', 0, false, 1, 0],
    ] as const)(
        '%s from %i (button: %s, %i entries) → %p',
        (key, here, onButton, count, expected) => {
            expect(moreEntryTarget(key, here, onButton, count)).toBe(expected);
        }
    );
});

describe('moveMoreFocus', () => {
    let zone: HTMLElement;
    let button: HTMLButtonElement;
    let panel: HTMLElement;

    const entry = (html: string): void => {
        panel.insertAdjacentHTML('beforeend', html);
    };
    const key = (k: string, init: KeyboardEventInit = {}): KeyboardEvent =>
        new KeyboardEvent('keydown', { key: k, ...init });
    const focused = (): string | null =>
        (document.activeElement as HTMLElement | null)?.dataset['name'] ?? null;

    beforeEach(() => {
        zone = document.createElement('div');
        button = document.createElement('button');
        button.dataset['name'] = 'more';
        panel = document.createElement('div');
        entry('<a class="rail-more-link" href="/a" data-name="a">A</a>');
        // A greyed screen (no account yet): no link, Tab skips it.
        entry(
            '<a class="rail-more-link" aria-disabled="true" data-name="g">G</a>'
        );
        entry('<a class="rail-more-link" href="/b" data-name="b">B</a>');
        entry('<button class="rail-more-link" data-name="keys">?</button>');
        zone.append(button, panel);
        document.body.appendChild(zone);
    });

    afterEach(() => zone.remove());

    it('lists the reachable entries: links with a target, then the keyboard list', () => {
        expect(moreEntries(panel).map((e) => e.dataset['name'])).toEqual([
            'a',
            'b',
            'keys',
        ]);
    });

    it('walks the entries with ↓ ↑ Home End, the greyed one skipped, the keyboard list reached', () => {
        button.focus();
        const steps: [string, string][] = [
            ['ArrowDown', 'a'],
            ['ArrowDown', 'b'],
            ['ArrowDown', 'keys'],
            ['ArrowDown', 'keys'],
            ['ArrowUp', 'b'],
            ['Home', 'a'],
            ['ArrowUp', 'a'],
            ['End', 'keys'],
        ];
        for (const [k, name] of steps) {
            expect(moveMoreFocus(key(k), button, panel)).toBe(true);
            expect(focused()).toBe(name);
        }
    });

    it('leaves a modified key, another key and a focus outside alone', () => {
        button.focus();
        for (const init of [
            { shiftKey: true },
            { altKey: true },
            { ctrlKey: true },
            { metaKey: true },
        ]) {
            expect(moveMoreFocus(key('ArrowDown', init), button, panel)).toBe(
                false
            );
            expect(focused()).toBe('more');
        }
        expect(moveMoreFocus(key('ArrowUp'), button, panel)).toBe(false);
        expect(moveMoreFocus(key('Enter'), button, panel)).toBe(false);
        expect(focused()).toBe('more');

        (document.activeElement as HTMLElement).blur();
        expect(moveMoreFocus(key('ArrowDown'), button, panel)).toBe(false);
        expect(document.activeElement).toBe(document.body);
    });

    it('does nothing in an empty panel', () => {
        panel.replaceChildren();
        button.focus();
        expect(moveMoreFocus(key('ArrowDown'), button, panel)).toBe(false);
        expect(focused()).toBe('more');
    });
});
