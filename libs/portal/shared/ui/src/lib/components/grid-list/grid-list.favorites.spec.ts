import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import axe from 'axe-core';
import { MockPipe } from 'ng-mocks';
import { drawnIcon, iconDrawing } from '@iptvnator/ui/icons/testing';
import { GridListComponent, type GridListItem } from './grid-list.component';

// C68 A (Hugo, 18 Nov 2026 at 14:00: « pour chaque vignette la mettre en
// favori […] en bas à gauche de chaque fiche dans la série film et direct en
// haut à droite »): the old card's star (`films.md` § 7, `.favBtn`), on the
// Films and Series cards and on the live tiles.
describe('GridListComponent — the star on each card (favoriteIds)', () => {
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
    const render = (
        favoriteIds: ReadonlySet<string> | null,
        {
            tiles = false,
            rows = false,
            items = films(),
            listed = null as ReadonlySet<string> | null,
        } = {}
    ) => {
        fixture.componentRef.setInput('listedIds', listed);
        fixture.componentRef.setInput('items', items);
        fixture.componentRef.setInput('type', tiles ? 'live' : 'vod');
        if (tiles) {
            fixture.componentRef.setInput('variant', 'logo');
            fixture.componentRef.setInput('auroraTiles', true);
        } else {
            fixture.componentRef.setInput('auroraCards', true);
            fixture.componentRef.setInput('listRows', rows);
        }
        fixture.componentRef.setInput('favoriteIds', favoriteIds);
        fixture.detectChanges();
        return Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    };
    const star = (card: HTMLElement) =>
        card.querySelector<HTMLElement>('[data-test-id="grid-card-fav"]');
    const bookmark = (card: HTMLElement) =>
        card.querySelector<HTMLElement>('[data-test-id="grid-card-list"]');

    it('draws no star until the favourites are read, nor on another grid', () => {
        const cards = render(null);
        expect(cards).toHaveLength(3);
        expect(
            host.querySelectorAll('[data-test-id="grid-card-fav"]')
        ).toHaveLength(0);
        expect(host.classList).not.toContain('grid-list--favorites');
    });

    it('lights the favourites, in the poster zone of each card with a provider id', () => {
        const cards = render(new Set(['12']));
        expect(host.classList).toContain('grid-list--favorites');

        const [dune, hope, nameless] = cards.map(star);
        expect(dune).not.toBeNull();
        expect(dune?.parentElement?.classList).toContain('grid-card-fav-zone');
        expect(dune?.classList).not.toContain('is-on');
        expect(dune?.getAttribute('aria-pressed')).toBe('false');
        expect(dune?.getAttribute('aria-label')).toBe(
            'PORTALS.ADD_TO_FAVORITES'
        );
        expect(dune?.textContent).toBe('');
        expect(drawnIcon(dune)).toEqual(iconDrawing('star_border'));
        // Never focusable, not even out of the tab order: the card stays the
        // one stop per title (axe, the last test below).
        expect(dune?.tagName).toBe('SPAN');
        expect(dune?.getAttribute('role')).toBe('button');
        expect(dune?.hasAttribute('tabindex')).toBe(false);

        expect(hope?.classList).toContain('is-on');
        expect(hope?.getAttribute('aria-pressed')).toBe('true');
        expect(hope?.getAttribute('aria-label')).toBe(
            'PORTALS.REMOVE_FROM_FAVORITES'
        );
        expect(drawnIcon(hope)).toEqual(iconDrawing('star'));
        // A plain span, as the veil's chevron (R1): no MatIcon; since C99 A
        // it holds the registry's star, not the Material Icons font's.
        expect(hope?.querySelector('mat-icon')).toBeNull();
        expect(
            hope?.querySelector(':scope > span.mat-icon > svg')
        ).not.toBeNull();
        expect(hope?.querySelector('.material-icons')).toBeNull();

        expect(nameless).toBeNull();
    });

    it('toggles without opening the card', () => {
        const cards = render(new Set());
        const opened = jest.fn();
        const toggled = jest.fn();
        fixture.componentInstance.itemClicked.subscribe(opened);
        fixture.componentInstance.favoriteToggled.subscribe(toggled);

        const dune = star(cards[0]) as HTMLElement;
        dune.click();
        dune.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        for (const key of ['Enter', ' ']) {
            dune.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true })
            );
        }

        expect(toggled).toHaveBeenCalledTimes(1);
        expect(toggled).toHaveBeenCalledWith(films()[0]);
        expect(opened).not.toHaveBeenCalled();

        // The card itself still opens.
        cards[0].click();
        expect(opened).toHaveBeenCalledTimes(1);
    });

    // Idea 122 (Hugo, 22 Dec 2026): « un bouton marque-page sur l'affiche ».
    it('draws the bookmark right after the star, filled on a title of his lists', () => {
        // Never before the star, nor where the page has no lists.
        expect(render(null, { listed: new Set(['12']) }).map(bookmark)).toEqual(
            [null, null, null]
        );
        expect(render(new Set()).map(bookmark)).toEqual([null, null, null]);

        const cards = render(new Set(['11']), { listed: new Set(['12']) });
        const [dune, hope, nameless] = cards.map(bookmark);
        expect(star(cards[0])?.nextElementSibling).toBe(dune);
        expect(dune?.classList).not.toContain('is-on');
        expect(dune?.getAttribute('aria-pressed')).toBe('false');
        expect(dune?.getAttribute('aria-label')).toBe('TITLE_LISTS.ADD');
        expect(drawnIcon(dune)).toEqual(iconDrawing('bookmark_border'));
        expect(hope?.classList).toContain('is-on');
        expect(hope?.getAttribute('aria-pressed')).toBe('true');
        expect(hope?.getAttribute('aria-label')).toBe('TITLE_LISTS.LISTED');
        expect(drawnIcon(hope)).toEqual(iconDrawing('bookmark'));
        // The two marks are apart: a listed title need not be a favourite.
        expect(star(cards[1])?.classList).not.toContain('is-on');
        expect(nameless).toBeNull();
    });

    it('asks for the lists of the title without opening the card nor touching its star', () => {
        const cards = render(new Set(), { listed: new Set() });
        const opened = jest.fn();
        const toggled = jest.fn();
        const asked = jest.fn();
        fixture.componentInstance.itemClicked.subscribe(opened);
        fixture.componentInstance.favoriteToggled.subscribe(toggled);
        fixture.componentInstance.listRequested.subscribe(asked);

        const dune = bookmark(cards[0]) as HTMLElement;
        dune.click();
        dune.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        for (const key of ['Enter', ' ']) {
            dune.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true })
            );
        }

        expect(asked).toHaveBeenCalledTimes(1);
        expect(asked).toHaveBeenCalledWith(films()[0]);
        expect(opened).not.toHaveBeenCalled();
        expect(toggled).not.toHaveBeenCalled();
    });

    it('puts the star on the live tile itself, the catch-up badge kept', () => {
        const cards = render(new Set(['30']), {
            tiles: true,
            items: [
                {
                    xtream_id: 30,
                    title: 'FR: TF1',
                    tv_archive: 1,
                    tv_archive_duration: 3,
                },
                { xtream_id: 31, title: 'FR: France 2' },
            ],
        });
        const [tf1, france2] = cards.map(star);
        expect(tf1?.parentElement).toBe(cards[0]);
        expect(tf1?.classList).toContain('is-on');
        expect(france2?.classList).not.toContain('is-on');
        expect(
            cards[0].querySelector('[data-test-id="grid-catchup-badge"]')
        ).not.toBeNull();
    });

    // axe, « nested-interactive » (serious): seen on Direct's tiles by the
    // web captures, 20 Nov 2026 at 05:44. The card is the button, so a
    // control that can take the focus inside it — even out of the tab order
    // — is read by assistive technologies as part of the card. The star stays
    // a click target, never a focusable one, on all three faces of the grid.
    it.each([
        ['the live tiles', { tiles: true }],
        ['the Films cards', { listed: new Set(['11']) }],
        ['the list rows', { rows: true }],
    ])(
        'nests no focusable control in the card, on %s (axe)',
        async (_face, face) => {
            const cards = render(new Set(['12']), face);
            expect(cards.map(star).filter(Boolean)).toHaveLength(2);

            const results = await axe.run(host, {
                runOnly: { type: 'rule', values: ['nested-interactive'] },
            });

            // Checked on the cards, not skipped for want of one.
            expect(results.passes.map((rule) => rule.id)).toContain(
                'nested-interactive'
            );
            expect(
                results.violations.flatMap((rule) =>
                    rule.nodes.map((node) => node.target.join(' '))
                )
            ).toEqual([]);
        }
    );
});
