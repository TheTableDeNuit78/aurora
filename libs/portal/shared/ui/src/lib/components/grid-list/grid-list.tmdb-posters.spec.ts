import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import {
    TMDB_CARD_POSTER_BASE,
    TmdbCardPostersService,
} from '@iptvnator/services';
import type { TmdbCardTitleCandidate } from '@iptvnator/shared/interfaces';
import { GridListComponent } from './grid-list.component';

// C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): a film or series card whose
// addresses all broke — its own, then its TMDB twin (C160 b) — takes the
// poster the French-names pass kept for it, before its letters; asked only by
// such cards. Direct's logos never ask.
const DEAD = 'https://posters.test/broken.jpg';
const TWIN_HOST = 'http://dino.proxytx.cloud/images/movies//';
const FILE = '4eovOD3B1W4EpPGFdLezjYesVfz.jpg';
const TWIN = 'https://image.tmdb.org/t/p/w500/' + FILE;
const NEMO = `${TMDB_CARD_POSTER_BASE}/nemo.jpg`;

describe('GridListComponent — a dead card takes its TMDB poster (C161 c)', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let asked: TmdbCardTitleCandidate[][];

    beforeEach(async () => {
        asked = [];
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
        TestBed.inject(TmdbCardPostersService).install({
            enabled: () => true,
            lookUp: async (titles, heard) => {
                asked.push([...titles]);
                heard(
                    titles.map((title) => [
                        title,
                        title.title.includes('Nemo') ? '/nemo.jpg' : null,
                    ])
                );
            },
        });
        fixture = TestBed.createComponent(GridListComponent);
    });

    const render = (
        items: readonly object[],
        options: { type?: string; rows?: boolean } = {}
    ) => {
        fixture.componentRef.setInput('items', items);
        fixture.componentRef.setInput('type', options.type ?? 'vod');
        if (!options.type || options.type === 'series')
            fixture.componentRef.setInput('auroraCards', true);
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
    /** The worker's answer, then the cards' new render. */
    const answered = async () => {
        await fixture.whenStable();
        fixture.detectChanges();
    };

    it('asks nothing while a card draws its own poster', async () => {
        render([
            { id: 1, title: 'FR - Le Monde de Nemo (2003)', poster_url: DEAD },
        ]);
        await answered();
        expect(asked).toEqual([]);
    });

    it('draws TMDB’s poster once its own address broke, then its letters if that breaks too', async () => {
        const [card] = render([
            { id: 1, title: 'FR - Le Monde de Nemo (2003)', poster_url: DEAD },
        ]);
        breakImage(card);
        expect(imageOf(card)).toBeNull();
        await answered();
        expect(asked).toEqual([
            [{ title: 'FR - Le Monde de Nemo (2003)', type: 'movie' }],
        ]);
        expect(srcOf(card)).toBe(NEMO);
        expect(imageOf(card)?.style.display).toBe('');

        breakImage(card);
        expect(imageOf(card)).toBeNull();
        expect(initialsOf(card)?.classList).not.toContain(
            'grid-poster-initials--waiting'
        );
        await answered();
        expect(asked).toHaveLength(1);
    });

    it('comes after the TMDB twin, never before it', async () => {
        const [card] = render([
            {
                id: 1,
                title: 'FR - Le Monde de Nemo (2003)',
                poster_url: TWIN_HOST + FILE,
            },
        ]);
        breakImage(card);
        expect(srcOf(card)).toBe(TWIN);
        await answered();
        expect(asked).toEqual([]);
        breakImage(card);
        await answered();
        expect(srcOf(card)).toBe(NEMO);
    });

    it('draws it on a card that has no poster at all, and a series asks as a series', async () => {
        const [card] = render([{ id: 1, title: 'FR - Nemo la série (2020)' }], {
            type: 'series',
        });
        await answered();
        expect(asked).toEqual([
            [{ title: 'FR - Nemo la série (2020)', type: 'series' }],
        ]);
        expect(srcOf(card)).toBe(NEMO);
    });

    it('keeps the letters when TMDB has no poster for it, asked once for every dead card', async () => {
        const cards = render(
            [1, 2, 3].map((n) => ({
                id: n,
                title: `FR - Inconnu ${n} (2020)`,
                poster_url: `${DEAD}?${n}`,
            }))
        );
        // Their errors before one render, as the app's zoneless scheduler
        // folds the errors of a moment into one: one call for them all.
        cards.forEach((card) =>
            imageOf(card)?.dispatchEvent(new Event('error'))
        );
        fixture.detectChanges();
        await answered();
        expect(asked).toEqual([
            [1, 2, 3].map((n) => ({
                title: `FR - Inconnu ${n} (2020)`,
                type: 'movie',
            })),
        ]);
        expect(cards.map(imageOf)).toEqual([null, null, null]);
    });

    it('does the same in the list view', async () => {
        const [row] = render(
            [
                {
                    id: 1,
                    title: 'FR - Le Monde de Nemo (2003)',
                    poster_url: DEAD,
                },
            ],
            { rows: true }
        );
        breakImage(row);
        await answered();
        expect(srcOf(row)).toBe(NEMO);
    });

    it("never asks for Direct's logos", async () => {
        const [tile] = render(
            [{ stream_id: 1, name: 'Nemo TV', stream_icon: DEAD }],
            { type: 'live' }
        );
        breakImage(tile);
        await answered();
        expect(asked).toEqual([]);
    });
});
