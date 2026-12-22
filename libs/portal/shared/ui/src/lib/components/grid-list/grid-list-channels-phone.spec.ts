import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GridListComponent, type GridListItem } from './grid-list.component';

// T-TEL-CHAINES (Hugo, 7 Dec 2026 at 19:53 and 21:10: « fait les autres ecrans
// de telephone », « termine aussi toute la maquette du téléphone »): on a
// phone held upright, a channel of Direct's tiles and of the Favourites'
// channels is drawn as a row, as `maquettes/direct.html` (:52-57, :158-200),
// not as a framed card. The sheet is read as text, as
// `grid-list-tiles-look.spec.ts` does (no `sass` at the root of node_modules).
const PHONE =
    '@media (hover: none) and (pointer: coarse) and (max-width: 699px)';
const HOST = ':host.grid-list--tiles:not(.grid-list--channel-rows)';

interface Block {
    readonly selector: string;
    own: string;
    readonly children: Block[];
}

interface Rule {
    readonly path: readonly string[];
    /** The rule's own declarations, one space apart, nested blocks left out. */
    readonly own: string;
}

/** The sheet's blocks, nested as written, comments left out. */
const parse = (scss: string): Block => {
    const source = scss
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/.*$/gm, '$1');
    const root: Block = { selector: '', own: '', children: [] };
    const stack: Block[] = [root];
    let buffer = '';
    for (const char of source) {
        const current = stack[stack.length - 1];
        if (char === '{') {
            const block: Block = {
                selector: buffer.trim().replace(/\s+/g, ' '),
                own: '',
                children: [],
            };
            current.children.push(block);
            stack.push(block);
            buffer = '';
        } else if (char === '}') {
            current.own += buffer;
            buffer = '';
            stack.pop();
        } else if (char === ';') {
            current.own += ` ${buffer.trim()};`;
            buffer = '';
        } else {
            buffer += char;
        }
    }
    return root;
};

const flatten = (
    block: Block,
    path: readonly string[],
    into: Rule[] = []
): Rule[] => {
    for (const child of block.children) {
        const childPath = [...path, child.selector];
        into.push({
            path: childPath,
            own: child.own.replace(/\s+/g, ' ').trim(),
        });
        flatten(child, childPath, into);
    }
    return into;
};

/** The selectors a block's selector list names. */
const namesOf = (selector: string) =>
    selector.split(',').map((name) => name.trim());

/** The rules whose selector list names `selector`, `within` these parents. */
const rulesOf = (
    rules: readonly Rule[],
    selector: string,
    within: readonly string[] = []
): Rule[] =>
    rules.filter((rule) => {
        const parents = rule.path.slice(0, -1);
        return (
            namesOf(rule.path[rule.path.length - 1]).includes(selector) &&
            within.every((part) =>
                parents.some((parent) => namesOf(parent).includes(part))
            )
        );
    });

const sheetOf = (file: string) =>
    parse(readFileSync(join(__dirname, file), 'utf8'));

describe('Direct’s channels on a phone held upright (T-TEL-CHAINES)', () => {
    const sheet = sheetOf('grid-list-channels-phone.scss');
    const phone = sheet.children.filter((block) => block.selector === PHONE);
    const rules = phone.length === 1 ? flatten(phone[0], []) : [];
    /** The one rule naming `selector` (its own declarations). */
    const rule = (selector: string, within: readonly string[] = []) => {
        const found = rulesOf(rules, selector, within);
        if (found.length !== 1) {
            throw new Error(
                `${found.length} rules name ${selector}, one expected`
            );
        }
        return found[0].own;
    };
    const row = '.grid-list__grid mat-card.grid-card--tile';

    it('writes every rule inside the phone query, for the tiles only', () => {
        const outside = sheet.children
            .filter((block) => block.selector !== PHONE)
            .map((block) => block.selector);
        if (sheet.own.trim() !== '') {
            outside.push(sheet.own.trim());
        }
        expect(outside).toEqual([]);
        expect(phone).toHaveLength(1);
        // Never the list view, never Films' cards (`.grid-list--aurora`).
        expect(phone[0].own.trim()).toBe('');
        expect(phone[0].children.map((block) => block.selector)).toEqual([
            HOST,
        ]);
        expect(rules.length).toBeGreaterThan(20);
    });

    it('lays one column, whatever the size, with no gap', () => {
        const grid = rule('.grid-list__grid');
        expect(grid).toContain('grid-template-columns: minmax(0, 1fr);');
        expect(grid).toContain('gap: 0;');
    });

    it('draws a row, no card: 48px minmax(0, 1fr) auto, 10px 16px, a line between two', () => {
        expect(
            rules.some((one) =>
                one.own.includes(
                    'grid-template-columns: 48px minmax(0, 1fr) auto'
                )
            )
        ).toBe(true);
        expect(
            rules.some((one) => one.own.includes('border-top: 1px solid'))
        ).toBe(true);

        const own = rulesOf(rules, row)
            .map((one) => one.own)
            .join(' ');
        expect(own).toContain('display: grid;');
        expect(own).toContain(
            'grid-template-columns: 48px minmax(0, 1fr) auto;'
        );
        expect(own).toContain('gap: 12px;');
        expect(own).toContain('padding: 10px 16px;');
        // Direct's line, which a page without it sets transparent.
        expect(own).toContain(
            'border-top: 1px solid var(--grid-row-line, #2a2a36);'
        );
        expect(own).toContain('border-radius: 0;');
        expect(own).toContain('background: transparent;');
        // One height for every row (the render window measures one pitch).
        expect(own).toContain('box-sizing: border-box;');
        expect(own).toContain('height: 71px;');
        expect(own).toContain('contain-intrinsic-size: auto 71px;');
        // The first row's line is there, transparent: the same height.
        expect(rule(`${row}:first-child`)).toBe(
            'border-top-color: transparent;'
        );
        // Touched, it neither lifts nor lights.
        const touched = rule('&:hover', [row]);
        expect(touched).toContain('transform: none;');
        expect(touched).toContain('background: transparent;');
    });

    it('draws the logo 48 × 48 with 12px corners, the initials inside', () => {
        const logo = rule('.channel-tile-logo');
        expect(logo).toContain('width: 48px;');
        expect(logo).toContain('height: 48px;');
        expect(logo).toContain('border-radius: 12px;');
        expect(logo).toContain('grid-area: 1 / 1;');
        expect(rule('.channel-tile-initials')).toContain('font-size: 12px;');
    });

    it('writes « FR » as a badge, the name in 15px 600, the number hidden', () => {
        const badge = rule('.channel-tile-prefix');
        expect(badge).toContain('height: 20px;');
        expect(badge).toContain('padding: 0 6px;');
        expect(badge).toContain('border-radius: 6px;');
        expect(badge).toContain('font-size: 11px;');
        expect(badge).toContain('background: rgba(0, 0, 0, 0.62);');
        expect(rule('.channel-tile-number')).toContain('display: none;');
        expect(rule('.channel-tile-title')).toContain('font-weight: 600;');
        expect(rule('.channel-tile-text')).toContain('gap: 2px;');
    });

    it('writes the programme in 13px grey, its 6px red dot, the 4px bar', () => {
        const now = rule('.channel-tile-now');
        expect(now).toContain('font-size: 13px;');
        expect(now).toContain('color: #a3a3b3;');
        expect(now).toContain('gap: 6px;');
        // No programme: the name alone, in the middle of the row.
        expect(rule('&:empty', ['.channel-tile-now'])).toBe('display: none;');
        const dot = rule('.channel-tile-live-dot');
        expect(dot).toContain('width: 6px;');
        expect(dot).toContain('height: 6px;');
        expect(dot).toContain('background: #ff5a6a;');
        const bar = rule('.channel-tile-bar');
        expect(bar).toContain('height: 4px;');
        expect(bar).toContain('margin-top: 4px;');
        expect(bar).toContain('border-radius: 4px;');
        expect(bar).toContain('background: rgba(255, 255, 255, 0.14);');
        // Its fill keeps its colour (the iris, grid-list-tiles-look.spec.ts).
        expect(rulesOf(rules, '.channel-tile-bar-fill')).toEqual([]);
    });

    it('ends the row with the catch-up, then the round 30px star, always shown', () => {
        const catchup = rule('.channel-tile-catchup');
        expect(catchup).toContain('position: static;');
        expect(catchup).toContain('grid-area: 1 / 3;');
        expect(catchup).toContain('font-size: 11px;');
        expect(catchup).toContain('color: #6f6f7d;');

        const star = rule('.grid-card-fav');
        expect(star).toContain('width: 30px;');
        expect(star).toContain('height: 30px;');
        expect(star).toContain('border-radius: 50%;');
        expect(star).toContain('border: 1px solid #2a2a36;');
        expect(star).toContain('background: #16161f;');
        expect(star).toContain('grid-area: 1 / 3;');
        // Always shown: no hover on a phone.
        expect(star).toContain('opacity: 1;');
        expect(star).toContain('position: relative;');
        expect(star).toContain('inset: auto;');
        expect(rule('.mat-icon', ['.grid-card-fav'])).toContain('width: 14px;');
        const lit = rule('&.is-on', ['.grid-card-fav']);
        expect(lit).toContain('color: #f5b941;');
        expect(lit).toContain('border-color: rgba(245, 185, 65, 0.5);');
        // 44px under the finger.
        expect(rule('&::after', ['.grid-card-fav'])).toContain(
            'inset: -7px -7px -7px -6px;'
        );
        expect(rule('.channel-tile-catchup + .grid-card-fav')).toBe(
            'margin-left: 22px;'
        );
    });

    it('puts the « ⚠ » and the hourglass after the name, at the text’s size', () => {
        const marks = rulesOf(rules, '.channel-tile-muted')
            .map((one) => one.own)
            .join(' ');
        expect(marks).toContain('position: static;');
        expect(marks).toContain('flex: none;');
        expect(marks).toContain('background: transparent;');
        expect(marks).toContain('color: #f5b941;');
        expect(rule('mat-icon', ['.channel-tile-muted'])).toContain(
            'width: 15px;'
        );
        // The hourglass keeps the tiles' grey: never the ⚠'s amber.
        expect(
            rulesOf(rules, '.channel-tile-unchecked').map((one) => one.own)
        ).toEqual([expect.not.stringContaining('color')]);
    });

    it('draws the loading rows in the row’s shape', () => {
        const skeleton = rulesOf(rules, '.grid-skeleton-card')
            .map((one) => one.own)
            .join(' ');
        expect(skeleton).toContain('height: 71px;');
        expect(skeleton).toContain('padding: 10px 16px;');
        expect(skeleton).toContain(
            'grid-template-columns: 48px minmax(0, 1fr);'
        );
        const thumb = rule('.grid-skeleton-thumb');
        expect(thumb).toContain('width: 48px;');
        expect(thumb).toContain('height: 48px;');
        expect(thumb).toContain('border-radius: 12px;');
    });

    // The mark moved into the name's line (the template): on the PC it stays
    // absolute on the tile's corner, and nothing between it and the tile is
    // positioned, so its place is the card's, as before.
    it('leaves the PC’s mark on the tile’s corner', () => {
        const pc = flatten(sheetOf('grid-list-tiles.scss'), []);
        const corner = rulesOf(pc, '.channel-tile-muted', [
            ':host.grid-list--tiles',
        ]);
        expect(corner).toHaveLength(1);
        expect(corner[0].own).toContain('position: absolute;');
        expect(corner[0].own).toContain('top: 10px;');
        expect(corner[0].own).toContain('left: 10px;');
        for (const box of ['.channel-tile-text', '.channel-tile-name']) {
            const own = rulesOf(pc, box)
                .map((one) => one.own)
                .join(' ');
            expect(own).not.toMatch(
                /position:|transform:|contain:|overflow:|filter:/
            );
        }
    });
});

describe('GridListComponent — the tile’s mark in its name’s line (T-TEL-CHAINES)', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let host: HTMLElement;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(GridListComponent);
        host = fixture.nativeElement as HTMLElement;
    });

    const channels = (): GridListItem[] => [
        { xtream_id: 101, title: 'TF1', stream_icon: '' },
        { xtream_id: 102, title: 'France 2', stream_icon: '' },
        { xtream_id: 103, title: 'M6', stream_icon: '' },
    ];
    const show = () => {
        fixture.componentRef.setInput('items', channels());
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('auroraTiles', true);
        fixture.componentRef.setInput('favoriteIds', new Set(['101']));
        // France 2 answers without a byte; TF1 is not asked yet.
        fixture.componentRef.setInput('mutedIds', new Set(['102']));
        fixture.componentRef.setInput('uncheckedIds', new Set(['101', '102']));
        fixture.detectChanges();
        return Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    };
    const marksOf = (card: HTMLElement, id: string) =>
        Array.from(
            card.querySelectorAll<HTMLElement>(`[data-test-id="${id}"]`)
        );
    const anyMark = '.channel-tile-muted, .channel-tile-unchecked';

    it('draws the « ⚠ » or the hourglass once, right after the name', () => {
        const [tf1, france2, m6] = show();

        const warning = marksOf(france2, 'channel-tile-muted');
        expect(warning).toHaveLength(1);
        expect(marksOf(france2, 'channel-tile-unchecked')).toEqual([]);
        const hourglass = marksOf(tf1, 'channel-tile-unchecked');
        expect(hourglass).toHaveLength(1);
        expect(marksOf(tf1, 'channel-tile-muted')).toEqual([]);
        expect(m6.querySelectorAll(anyMark)).toHaveLength(0);

        for (const mark of [warning[0], hourglass[0]]) {
            expect(
                mark.parentElement?.classList.contains('channel-tile-name')
            ).toBe(true);
            expect(
                mark.previousElementSibling?.classList.contains(
                    'channel-tile-title'
                )
            ).toBe(true);
            expect(mark.nextElementSibling).toBeNull();
            expect(mark.closest('.channel-tile-logo')).toBeNull();
            expect(mark.getAttribute('aria-hidden')).toBe('true');
        }
    });

    it('leaves the tile three parts: the logo, the body, the end', () => {
        for (const card of show()) {
            expect(
                Array.from(card.children).map((child) => child.classList[0])
            ).toEqual([
                'channel-tile-logo',
                'channel-tile-text',
                'grid-card-fav',
            ]);
            expect(
                Array.from(card.children).filter((child) =>
                    child.matches(anyMark)
                )
            ).toEqual([]);
        }
    });
});
