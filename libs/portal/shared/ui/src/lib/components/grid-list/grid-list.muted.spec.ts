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
    // old round « ⚠ » sits on the logo, which fades to 0.55; the list view
    // had none (`LivePage.tsx:144-165`).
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

        it('puts none on the list view’s rows, as the old list', () => {
            const rows = show(true);

            expect(rows.map((row) => badge(row))).toEqual([null, null]);
        });
    });
});
