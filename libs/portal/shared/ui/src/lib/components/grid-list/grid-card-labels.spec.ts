import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import {
    setCardTitleTranslator,
    setHeardFrenchLabel,
} from '@iptvnator/shared/interfaces';
import { MockPipe } from 'ng-mocks';
import {
    createGridCardLabelReader,
    gridCardLabels,
    gridCardQualityClass,
} from './grid-card-labels';
import { GridListComponent, type GridListItem } from './grid-list.component';

// Idée 22, C106 A (Hugo, 22 Nov 2026 at 15:48): « NOUVEAU » stays two weeks
// after the provider added a title, and leaves as soon as its sheet is opened
// on this account (`OpenedSheetsService`, read by the page into `openedIds`).
describe('« NOUVEAU » leaves once the sheet is opened (idée 22)', () => {
    const NOW = Date.UTC(2026, 10, 22, 16, 0);
    const added = String(Math.floor((NOW - 2 * 24 * 60 * 60 * 1000) / 1000));

    it('drops the badge of a new title whose sheet was opened', () => {
        expect(gridCardLabels({ added }, 'Dune', NOW).isNew).toBe(true);
        expect(
            gridCardLabels({ added }, 'Dune', NOW, null, null, false).isNew
        ).toBe(true);
        expect(
            gridCardLabels({ added }, 'Dune', NOW, null, null, true).isNew
        ).toBe(false);
    });

    it('reads a card afresh when its sheet is opened, and keeps it otherwise', () => {
        let opened = false;
        const read = createGridCardLabelReader(
            () => null,
            () => null,
            () => opened
        );
        const card = { added: String(Math.floor(Date.now() / 1000)) };

        const first = read(card, 'Dune');
        expect(first.isNew).toBe(true);
        expect(read(card, 'Dune')).toBe(first);

        opened = true;
        expect(read(card, 'Dune').isNew).toBe(false);
    });

    // C144 a (Hugo, 25 Nov 2026 at 16:22): a card already drawn takes the
    // French name TMDB gives later, and goes back when it is forgotten.
    it('reads a card afresh when its French name arrives or leaves', () => {
        const names = new Map<string, string>();
        setCardTitleTranslator((raw) => names.get(raw));
        try {
            const read = createGridCardLabelReader(
                () => null,
                () => null
            );
            const card = { added };
            const first = read(card, 'FR - The Odyssey (2026)');
            expect(first.name).toBe('The Odyssey (2026)');
            expect(read(card, 'FR - The Odyssey (2026)')).toBe(first);

            names.set('FR - The Odyssey (2026)', "L'Odyssée");
            const french = read(card, 'FR - The Odyssey (2026)');
            expect(french.name).toBe("L'Odyssée (2026)");
            expect(french.language).toBe(first.language);
            expect(read(card, 'FR - The Odyssey (2026)')).toBe(french);

            names.clear();
            expect(read(card, 'FR - The Odyssey (2026)').name).toBe(
                'The Odyssey (2026)'
            );
        } finally {
            setCardTitleTranslator(null);
        }
    });

    // Hugo, 20 Dec 2026 at 01:55 (« changer l'étiquette en français »): a card
    // already drawn takes « FR » once its title is heard in French.
    it('reads a card afresh when its title is heard in French, or no more', () => {
        let heard = false;
        setHeardFrenchLabel(() => heard);
        try {
            const read = createGridCardLabelReader(
                () => null,
                () => null
            );
            const card = { added };
            const first = read(card, 'NL - Synthetic Ghosts (2021)');
            expect(first.language).toBe('NL');

            heard = true;
            const french = read(card, 'NL - Synthetic Ghosts (2021)');
            expect(french).toMatchObject({
                name: 'Synthetic Ghosts (2021)',
                language: 'FR',
            });
            expect(read(card, 'NL - Synthetic Ghosts (2021)')).toBe(french);

            heard = false;
            expect(read(card, 'NL - Synthetic Ghosts (2021)').language).toBe(
                'NL'
            );
        } finally {
            setHeardFrenchLabel(null);
        }
    });

    // Hugo, 25 Dec 2026 at 20:04 (« me proposer sur ceux que j'ai dl si
    // meilleure qualité ») : « Mes fichiers » finds it after the card is drawn.
    it('reads a card afresh when a better picture is found, and says it with its tags', () => {
        let offeredQuality: string | null = null;
        const read = createGridCardLabelReader(
            () => null,
            () => null
        );
        const card = {
            get offeredQuality() {
                return offeredQuality;
            },
        };
        const first = read(card, 'Dune (2021)');
        expect(first.qualities).toEqual([]);
        expect(read(card, 'Dune (2021)')).toBe(first);

        offeredQuality = '4K dispo';
        const offered = read(card, 'Dune (2021)');
        expect(offered.qualities).toEqual(['4K dispo']);
        expect(read(card, 'Dune (2021)')).toBe(offered);
        expect(gridCardQualityClass('4K dispo')).toBe('grid-card-tag--4k');
        expect(
            gridCardLabels({ offeredQuality }, 'Dune HDR', NOW).qualities
        ).toEqual(['HDR', '4K dispo']);
    });

    describe('on the grid (openedIds)', () => {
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
                                (value: string | null | undefined) =>
                                    value ?? ''
                            ),
                        ],
                    },
                })
                .compileComponents();

            fixture = TestBed.createComponent(GridListComponent);
            host = fixture.nativeElement as HTMLElement;
        });

        const today = () => String(Math.floor(Date.now() / 1000));
        const render = (
            type: 'vod' | 'series',
            items: GridListItem[],
            openedIds: ReadonlySet<string> | null
        ) => {
            fixture.componentRef.setInput('items', items);
            fixture.componentRef.setInput('type', type);
            fixture.componentRef.setInput('auroraCards', true);
            fixture.componentRef.setInput('openedIds', openedIds);
            fixture.detectChanges();
            return Array.from(
                host.querySelectorAll<HTMLElement>('mat-card')
            ).map(
                (card) => !!card.querySelector('[data-test-id="grid-card-new"]')
            );
        };

        it('keeps « NOUVEAU » on every new film without a list', () => {
            const films = [
                { xtream_id: 11, title: 'Dune', added: today() },
                { xtream_id: 12, title: 'Hope Floats', added: today() },
            ];
            expect(render('vod', films, null)).toEqual([true, true]);
        });

        it('drops it from the film whose sheet was opened, by its provider id', () => {
            const films = [
                { xtream_id: 11, title: 'Dune', added: today() },
                { xtream_id: 12, title: 'Hope Floats', added: today() },
            ];
            expect(render('vod', films, new Set(['12']))).toEqual([
                true,
                false,
            ]);
        });

        it('knows a series by its series id, and follows a sheet opened later', () => {
            const series = [
                { series_id: 77, title: 'Dark', added: today() },
                { series_id: 78, title: 'Lupin', added: today() },
            ];
            expect(render('series', series, new Set())).toEqual([true, true]);

            fixture.componentRef.setInput('openedIds', new Set(['78']));
            fixture.detectChanges();
            expect(
                Array.from(host.querySelectorAll<HTMLElement>('mat-card')).map(
                    (card) =>
                        !!card.querySelector('[data-test-id="grid-card-new"]')
                )
            ).toEqual([true, false]);
        });
    });
});

// Hugo, 27 Nov 2026 at 12:52: « Faites le [badge] du 4K, faudrait vraiment le
// mettre. C'est du 4K. Mais j'ai pas envie de voir chaque flux » — in
// « VOD - FRENCH 4K », only the 2 films whose name said 4K had it.
describe('the 4K badge of a 4K category', () => {
    const NOW = Date.UTC(2026, 10, 27, 13, 0);
    const qualities = (title: string, category: string | null) =>
        gridCardLabels({}, title, NOW, null, category).qualities;

    it('puts « 4K » on every title of a category that says 4K or UHD', () => {
        expect(qualities('Dune', 'VOD - FRENCH 4K')).toEqual(['4K']);
        expect(qualities('Dune VOSTFR', '|FR| FILMS UHD')).toEqual([
            '4K',
            'VOSTFR',
        ]);
        expect(qualities('Dark', 'SÉRIES 4K HDR')).toEqual(['4K']);
    });

    it('keeps what the title says, once', () => {
        expect(qualities('Dune 4K HDR', 'VOD - FRENCH 4K')).toEqual([
            '4K',
            'HDR',
        ]);
        // The title's own definition is its own.
        expect(qualities('Dune FHD', 'VOD - FRENCH 4K')).toEqual(['FHD']);
    });

    it('leaves the other categories, and 4K inside a word, as they were', () => {
        expect(qualities('Dune', 'VOD - FRENCH')).toEqual([]);
        expect(qualities('Dune', null)).toEqual([]);
        expect(qualities('Dune', 'VOD - 4KIDS')).toEqual([]);
        expect(qualities('Dune 4K', 'VOD - FRENCH')).toEqual(['4K']);
    });

    describe('on the grid (categoryNames)', () => {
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
                                (value: string | null | undefined) =>
                                    value ?? ''
                            ),
                        ],
                    },
                })
                .compileComponents();

            fixture = TestBed.createComponent(GridListComponent);
            host = fixture.nativeElement as HTMLElement;
        });

        it.each(['vod', 'series'] as const)(
            'frames « 4K » on each %s card of a 4K category, and none elsewhere',
            (type) => {
                const id = type === 'vod' ? 'xtream_id' : 'series_id';
                fixture.componentRef.setInput('items', [
                    { [id]: 1, title: 'Dune', category_id: 7 },
                    { [id]: 2, title: 'Hope Floats', category_id: 8 },
                ]);
                fixture.componentRef.setInput('type', type);
                fixture.componentRef.setInput('auroraCards', true);
                fixture.componentRef.setInput(
                    'categoryNames',
                    new Map([
                        ['7', 'VOD - FRENCH 4K'],
                        ['8', 'VOD - FRENCH'],
                    ])
                );
                fixture.detectChanges();
                expect(
                    Array.from(
                        host.querySelectorAll<HTMLElement>('mat-card')
                    ).map((card) =>
                        Array.from(
                            card.querySelectorAll('.grid-card-tag--4k')
                        ).map((tag) => tag.textContent?.trim())
                    )
                ).toEqual([['4K'], []]);
            }
        );
    });
});
