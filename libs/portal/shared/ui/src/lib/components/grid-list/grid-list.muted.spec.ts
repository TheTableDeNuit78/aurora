import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { GridListComponent, type GridListItem } from './grid-list.component';

// C72 A (Hugo, 18 Nov 2026 at 20:05): a film known to answer without a byte
// keeps its card, its picture faded (the old `.mediaCard.muet .poster`,
// `films.md` § 7: opacity 0.72).
describe('GridListComponent — a muted film’s card (mutedIds)', () => {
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

    const films = (): GridListItem[] => [
        { xtream_id: 11, title: 'FR - Dune (2021)' },
        { xtream_id: 12, title: 'EN - Hope Floats (1998)' },
        { title: 'No provider id' },
    ];
    const render = (mutedIds: ReadonlySet<string> | null) => {
        fixture.componentRef.setInput('items', films());
        fixture.componentRef.setInput('type', 'vod');
        fixture.componentRef.setInput('auroraCards', true);
        fixture.componentRef.setInput('mutedIds', mutedIds);
        fixture.detectChanges();
        return Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    };
    const muted = (cards: HTMLElement[]) =>
        cards.map((card) => card.classList.contains('grid-card--muted'));

    it('fades no card without a list', () => {
        expect(muted(render(null))).toEqual([false, false, false]);
    });

    it('fades only the muted films, by their provider id', () => {
        expect(muted(render(new Set(['12'])))).toEqual([false, true, false]);
    });

    // C103 A: a series read without the database has its `series_id` only —
    // the id its muted list keeps (`mutedTitleIdOf`), never an episode's.
    it('knows a series by its series id when it has no provider id', () => {
        fixture.componentRef.setInput('items', [
            { series_id: 77, title: 'Dark' },
            { series_id: 78, title: 'Lupin' },
        ]);
        fixture.componentRef.setInput('type', 'series');
        fixture.componentRef.setInput('auroraCards', true);
        fixture.componentRef.setInput('mutedIds', new Set(['78']));
        fixture.detectChanges();

        expect(
            muted(Array.from(host.querySelectorAll<HTMLElement>('mat-card')))
        ).toEqual([false, true]);
    });

    // C103 A (direct.md § 2, `styles.css:3380-3395`): on Direct's tiles the
    // old round « ⚠ » sits on the logo, which fades to 0.55; the old list
    // view had none (`LivePage.tsx:144-165`) — ours has, since C241 b.
    describe('a muted channel on Direct', () => {
        const channels = (): GridListItem[] => [
            { xtream_id: 101, title: 'TF1', stream_icon: '' },
            { xtream_id: 102, title: 'France 2', stream_icon: '' },
        ];
        const show = (rows: boolean) => {
            fixture.componentRef.setInput('items', channels());
            fixture.componentRef.setInput('type', 'live');
            fixture.componentRef.setInput('variant', 'logo');
            fixture.componentRef.setInput('auroraTiles', true);
            fixture.componentRef.setInput('listRows', rows);
            fixture.componentRef.setInput('mutedIds', new Set(['102']));
            fixture.detectChanges();
            return Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
        };
        const badge = (card: HTMLElement) =>
            card.querySelector<HTMLElement>(
                '[data-test-id="channel-tile-muted"]'
            );

        it('puts the « ⚠ » on the muted tile only, with the old sentence', () => {
            const [tf1, france2] = show(false);

            expect(badge(tf1)).toBeNull();
            const mark = badge(france2);
            expect(mark).not.toBeNull();
            expect(mark?.getAttribute('title')).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.MUTED_TITLE'
            );
            expect(
                mark?.querySelector('mat-icon')?.getAttribute('svgicon')
            ).toBe('warning');
            // Not inside the logo, which fades: the mark stays whole.
            expect(mark?.closest('.channel-tile-logo')).toBeNull();
            expect(france2.classList.contains('grid-card--muted')).toBe(true);
        });

        it('says it in the tile’s name, as the old title did', () => {
            const [tf1, france2] = show(false);

            expect(tf1.getAttribute('aria-label')).not.toContain(
                'WORKSPACE.SHOWCASE_TOOLBAR.MUTED_TITLE'
            );
            expect(france2.getAttribute('aria-label')).toContain(
                'WORKSPACE.SHOWCASE_TOOLBAR.MUTED_TITLE'
            );
        });

        // C241 b (Hugo, 30 Nov 2026 at 19:32): the list view's rows say it
        // too — the old list had none; the view chosen no longer changes what
        // the app says of a channel.
        const rowMark = (row: HTMLElement, what: 'muted' | 'unchecked') =>
            row.querySelector<HTMLElement>(
                `[data-test-id="channel-row-${what}"]`
            );

        it('puts the « ⚠ » on the muted row too, by the star, in a place every row keeps (C241 b)', () => {
            const [tf1, france2] = show(true);

            expect(rowMark(tf1, 'muted')).toBeNull();
            const mark = rowMark(france2, 'muted');
            expect(mark).not.toBeNull();
            expect(mark?.getAttribute('title')).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.MUTED_TITLE'
            );
            expect(
                mark?.querySelector('mat-icon')?.getAttribute('svgicon')
            ).toBe('warning');
            // Its own place before the star: the row never moves.
            expect(mark?.parentElement?.classList).toContain(
                'channel-row-mark'
            );
            expect(
                tf1.querySelector('.channel-row-mark + .grid-row-end')
            ).not.toBeNull();
            expect(
                tf1.querySelector('.channel-row-mark')?.childElementCount
            ).toBe(0);
            // Never the tile's mark on a row.
            expect([tf1, france2].map(badge)).toEqual([null, null]);
            expect(france2.classList.contains('grid-card--muted')).toBe(true);
        });

        it('says it in the row’s name, as on the tile (C241 b)', () => {
            const [tf1, france2] = show(true);

            expect(tf1.getAttribute('aria-label')).not.toContain(
                'WORKSPACE.SHOWCASE_TOOLBAR.MUTED_TITLE'
            );
            expect(france2.getAttribute('aria-label')).toContain(
                'WORKSPACE.SHOWCASE_TOOLBAR.MUTED_TITLE'
            );
        });

        // 3R-T1, C232 a′ (Hugo, 30 Nov 2026 at 17:50): a channel not asked
        // of late carries a grey hourglass where the ⚠ would be — never both;
        // its name unchanged. On the rows too since C241 b.
        const hourglass = (card: HTMLElement) =>
            card.querySelector<HTMLElement>(
                '[data-test-id="channel-tile-unchecked"]'
            );
        const showUnchecked = (
            rows: boolean,
            uncheckedIds: ReadonlySet<string> | null
        ) => {
            fixture.componentRef.setInput('uncheckedIds', uncheckedIds);
            return show(rows);
        };

        it('puts a grey hourglass on the tiles not asked yet, the « ⚠ » winning (C232 a′)', () => {
            const [tf1] = showUnchecked(false, new Set(['101', '102']));

            const mark = hourglass(tf1);
            expect(mark).not.toBeNull();
            expect(mark?.classList.contains('channel-tile-unchecked')).toBe(
                true
            );
            expect(mark?.getAttribute('title')).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.UNCHECKED_TITLE'
            );
            // Drawn once for every tile, not a MatIcon each (R1).
            expect(mark?.querySelector('mat-icon')).toBeNull();
            expect(mark?.querySelector('.mat-icon svg')).not.toBeNull();
            expect(mark?.closest('.channel-tile-logo')).toBeNull();
            expect(badge(tf1)).toBeNull();
            expect(tf1.getAttribute('aria-label')).toBe(
                showUnchecked(false, null)[0].getAttribute('aria-label')
            );

            // France 2 answers without a byte: its ⚠, no hourglass.
            const [, mutedOne] = showUnchecked(false, new Set(['101', '102']));
            expect(hourglass(mutedOne)).toBeNull();
            expect(badge(mutedOne)).not.toBeNull();
        });

        it('puts no hourglass without the list', () => {
            expect(showUnchecked(false, null).map(hourglass)).toEqual([
                null,
                null,
            ]);
            expect(
                showUnchecked(true, null).map((row) =>
                    rowMark(row, 'unchecked')
                )
            ).toEqual([null, null]);
        });

        it('puts the grey hourglass on the rows not asked yet, the « ⚠ » winning (C241 b)', () => {
            const [tf1, france2] = showUnchecked(true, new Set(['101', '102']));

            const mark = rowMark(tf1, 'unchecked');
            expect(mark).not.toBeNull();
            expect(mark?.getAttribute('title')).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.UNCHECKED_TITLE'
            );
            // Drawn once for every row, as on the tile (R1).
            expect(mark?.querySelector('mat-icon')).toBeNull();
            expect(mark?.querySelector('.mat-icon svg')).not.toBeNull();
            expect(rowMark(tf1, 'muted')).toBeNull();
            expect(hourglass(tf1)).toBeNull();
            expect(tf1.getAttribute('aria-label')).toBe(
                showUnchecked(true, null)[0].getAttribute('aria-label')
            );

            // France 2 answers without a byte: its ⚠, no hourglass.
            expect(rowMark(france2, 'unchecked')).toBeNull();
            expect(rowMark(france2, 'muted')).not.toBeNull();
        });
    });
});
