import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { GridListComponent } from './grid-list.component';

// C160 b (Hugo, 27 Nov 2026 at 16:55: « C160 B »): a card whose poster breaks
// asks image.tmdb.org for the same file before writing its letters — 3 170 of
// Hugo's films point at a site whose name no longer exists, under TMDB's file
// names (`PosterTwins`, @iptvnator/ui/components). Its letters come only when
// every address broke; a site that broke three posters and drew none is asked
// for its twin first, for the rest of the session.
const HOST = 'http://dino.proxytx.cloud/images/movies//';
const FILE = '4eovOD3B1W4EpPGFdLezjYesVfz.jpg';
const DEAD = HOST + FILE;
const TWIN = 'https://image.tmdb.org/t/p/w500/' + FILE;
const file = (n: number) => `${'a'.repeat(24)}${n}${n}.jpg`;

describe('GridListComponent — a broken poster tries its TMDB twin (C160 b)', () => {
    let fixture: ComponentFixture<GridListComponent>;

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
    });

    const render = (
        items: readonly object[],
        options: { type?: string; rows?: boolean } = {}
    ) => {
        fixture.componentRef.setInput('items', items);
        fixture.componentRef.setInput('type', options.type ?? 'vod');
        // Films' and Series' cards; a live grid keeps IPTVnator's.
        if (!options.type) fixture.componentRef.setInput('auroraCards', true);
        if (options.rows) fixture.componentRef.setInput('listRows', true);
        fixture.detectChanges();
        return Array.from(
            (
                fixture.nativeElement as HTMLElement
            ).querySelectorAll<HTMLElement>(
                options.rows
                    ? '.grid-row-thumb'
                    : 'mat-card .card-thumbnail-container'
            )
        );
    };
    const imageOf = (card: HTMLElement) => card.querySelector('img');
    const srcOf = (card: HTMLElement) => imageOf(card)?.getAttribute('src');
    const breakImage = (card: HTMLElement) => {
        imageOf(card)?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
    };
    const initialsOf = (card: HTMLElement) =>
        card.querySelector<HTMLElement>('.grid-poster-initials');

    it('draws the TMDB twin when the poster breaks, then the letters when the twin breaks too', () => {
        const [card] = render([
            { id: 1, title: 'FR - Dune (2021)', poster_url: DEAD },
        ]);
        expect(srcOf(card)).toBe(DEAD);

        breakImage(card);
        // A new <img> for the new address: the broken one was hidden.
        expect(srcOf(card)).toBe(TWIN);
        expect(imageOf(card)?.style.display).toBe('');
        expect(initialsOf(card)?.classList).toContain(
            'grid-poster-initials--waiting'
        );

        breakImage(card);
        expect(imageOf(card)).toBeNull();
        expect(initialsOf(card)?.getAttribute('data-initials')).toBe('D');
        expect(initialsOf(card)?.classList).not.toContain(
            'grid-poster-initials--waiting'
        );
    });

    it('writes the letters at once for a broken poster with no TMDB file name', () => {
        const [card] = render([
            {
                id: 1,
                title: 'EN - Hope Floats (1998)',
                poster_url: 'https://posters.test/broken.jpg',
            },
        ]);
        breakImage(card);
        expect(imageOf(card)).toBeNull();
        expect(initialsOf(card)?.getAttribute('data-initials')).toBe('HF');
    });

    it('asks TMDB first on the cards of a site that broke three posters and drew none', () => {
        const cards = render(
            [1, 2, 3, 4].map((n) => ({
                id: n,
                title: `FR - Film ${n}`,
                poster_url: HOST + file(n),
            }))
        );
        expect(cards.map(srcOf)).toEqual(
            [1, 2, 3, 4].map((n) => HOST + file(n))
        );

        cards.slice(0, 3).forEach(breakImage);
        expect(srcOf(cards[3])).toBe(
            'https://image.tmdb.org/t/p/w500/' + file(4)
        );
        // Its own address stays behind the twin: one try of each.
        breakImage(cards[3]);
        expect(srcOf(cards[3])).toBe(HOST + file(4));
    });

    it('keeps a site alive once one of its posters drew', () => {
        const cards = render(
            [1, 2, 3, 4].map((n) => ({
                id: n,
                title: `FR - Film ${n}`,
                poster_url: HOST + file(n),
            }))
        );
        imageOf(cards[3])?.dispatchEvent(new Event('load'));
        cards.slice(0, 3).forEach(breakImage);
        expect(srcOf(cards[3])).toBe(HOST + file(4));
    });

    // Lock #11 (27 Nov 2026 at 19:52, Series visited first: 530 ms for a
    // ceiling of 500): a poster that draws changes nothing on screen, so it
    // runs no detection of the grid — the app is zoneless, and a template
    // `(load)` marked the grid for check at every poster a first visit loads.
    // That the site still counts as alive: the test above.
    it.each([
        ['the cards', false],
        ['the list view', true],
    ])(
        'a poster that draws runs no detection of the grid (%s)',
        async (_view, rows) => {
            const cards = render(
                [1, 2, 3].map((n) => ({
                    id: n,
                    title: `FR - Film ${n}`,
                    poster_url: HOST + file(n),
                })),
                { rows }
            );
            await fixture.whenStable();
            const grid = fixture.componentInstance as unknown as {
                shownPoster: (item: unknown) => unknown;
            };
            const shown = jest.spyOn(grid, 'shownPoster');

            cards.forEach((card) =>
                imageOf(card)?.dispatchEvent(new Event('load'))
            );
            await fixture.whenStable();

            expect(shown).not.toHaveBeenCalled();
            // The spy sees a detection when there is one: a break needs it.
            breakImage(cards[0]);
            expect(shown).toHaveBeenCalled();
        }
    );

    it('does the same in the list view', () => {
        const [row] = render(
            [{ id: 1, title: 'FR - Dune (2021)', poster_url: DEAD }],
            { rows: true }
        );
        expect(srcOf(row)).toBe(DEAD);
        breakImage(row);
        expect(srcOf(row)).toBe(TWIN);
    });

    it("leaves Direct's logos to their own address: a channel has no TMDB poster", () => {
        const [tile] = render(
            [{ stream_id: 1, name: 'Ciné+', stream_icon: DEAD }],
            { type: 'live' }
        );
        const before = srcOf(tile);
        expect(before).toBe(DEAD);
        breakImage(tile);
        expect(srcOf(tile)).not.toBe(TWIN);
    });
});
