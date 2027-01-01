import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatTooltip } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import type { PortalSeriesBadge } from '@iptvnator/portal/shared/util';
import { setCardTitleTranslator } from '@iptvnator/shared/interfaces';
import { PHONE_UPRIGHT_MEDIA } from '@iptvnator/ui/components';
import { drawnIcon, iconDrawing } from '@iptvnator/ui/icons/testing';
import {
    gridCardLabels,
    gridCardQualityClass,
    gridCardTooltip,
} from './grid-card-labels';
import { GridListComponent } from './grid-list.component';
import { posterHue } from './grid-poster-initials';

const DAY = 24 * 60 * 60;
const NOW = Date.UTC(2026, 10, 18, 8, 40);
const addedDaysAgo = (days: number, now = Date.now()) =>
    String(Math.floor(now / 1000) - Math.round(days * DAY));

// The old Aurora's Films card (`notes/ecrans-ancien/films.md` § 3, § 6.2;
// Hugo's capture 125202.png): « NOUVEAU » top left, the language bottom
// right, the name without its language under the poster.
describe('gridCardLabels', () => {
    it('writes the name without its language, framed apart, the year kept', () => {
        expect(
            gridCardLabels(
                { added: addedDaysAgo(3, NOW) },
                'AR - Resident Evil: Degeneration (2008)',
                NOW
            )
        ).toEqual({
            name: 'Resident Evil: Degeneration (2008)',
            language: 'AR',
            qualities: [],
            isNew: true,
            year: 2008,
            seriesBadge: null,
            initials: {
                letters: 'RE',
                hue: posterHue('AR - Resident Evil: Degeneration (2008)'),
            },
        });
    });

    // The old Series card (series.md, T7b): where a started series stands,
    // in « NOUVEAU »'s place.
    it("writes a started series' place, its hint, and no « NOUVEAU »", () => {
        const added = addedDaysAgo(2, NOW);
        const labels = (seriesBadge: PortalSeriesBadge) =>
            gridCardLabels({ added, seriesBadge }, 'The Office', NOW);
        expect(labels({ kind: 'episode', code: 'S02E06' })).toMatchObject({
            isNew: false,
            seriesBadge: {
                text: 'S02E06',
                labelKey: null,
                hintKey: 'WORKSPACE.SERIES_BADGE.EPISODE_HINT',
                hintParams: { code: 'S02E06' },
            },
        });
        expect(labels({ kind: 'next', code: 'S01E10' }).seriesBadge).toEqual({
            text: null,
            labelKey: 'WORKSPACE.SERIES_BADGE.NEXT',
            hintKey: 'WORKSPACE.SERIES_BADGE.NEXT_HINT',
            hintParams: { code: 'S01E10' },
        });
        expect(labels({ kind: 'next', code: null }).seriesBadge).toEqual({
            text: null,
            labelKey: 'WORKSPACE.SERIES_BADGE.NEXT',
            hintKey: 'WORKSPACE.SERIES_BADGE.NEXT_HINT_UNNUMBERED',
            hintParams: undefined,
        });
        expect(labels({ kind: 'started', code: null }).seriesBadge).toEqual({
            text: null,
            labelKey: 'WORKSPACE.SERIES_BADGE.STARTED',
            hintKey: 'WORKSPACE.SERIES_BADGE.STARTED_HINT',
            hintParams: undefined,
        });
        expect(gridCardLabels({ added }, 'The Office', NOW).seriesBadge).toBe(
            null
        );
    });

    it('reads the quality tags and Quebec as the home page does', () => {
        const labels = gridCardLabels({}, 'CAFR - Les Boys 4K HDR VOSTFR', NOW);
        expect(labels.language).toBe('Québec');
        expect(labels.qualities).toEqual(['4K', 'HDR', 'VOSTFR']);
        expect(labels.isNew).toBe(false);
    });

    it('keeps « NOUVEAU » for two weeks after the provider added it', () => {
        const at = (days: number, added: unknown = addedDaysAgo(days, NOW)) =>
            gridCardLabels({ added }, 'Dune', NOW).isNew;
        expect(at(0)).toBe(true);
        expect(at(13.9)).toBe(true);
        expect(at(14)).toBe(false);
        expect(at(40)).toBe(false);
        expect(at(1, Number(addedDaysAgo(1, NOW)))).toBe(true);
        expect(gridCardLabels({}, 'Dune', NOW).isNew).toBe(false);
        expect(gridCardLabels({ added: null }, 'Dune', NOW).isNew).toBe(false);
        expect(at(1, '')).toBe(false);
        expect(at(1, { when: 'soon' })).toBe(false);
    });

    it('drops « NOUVEAU » once the title was played, watched or started', () => {
        const added = addedDaysAgo(2, NOW);
        const isNew = (extra: object) =>
            gridCardLabels({ added, ...extra }, 'Dune', NOW).isNew;
        expect(isNew({ watchState: 'unwatched' })).toBe(true);
        expect(isNew({ watchState: 'watched' })).toBe(false);
        expect(isNew({ watchState: 'in-progress' })).toBe(false);
        expect(isNew({ progress: 40 })).toBe(false);
        expect(isNew({ progress: 0 })).toBe(true);
    });

    it('keeps a name the language rule would empty', () => {
        expect(gridCardLabels({}, 'Dune', NOW).name).toBe('Dune');
        expect(gridCardLabels({}, 'Dune', NOW).language).toBeNull();
    });

    it('gives each tag its old colour class', () => {
        expect(gridCardQualityClass('4K')).toBe('grid-card-tag--4k');
        expect(gridCardQualityClass('HDR')).toBe('grid-card-tag--hdr');
    });
});

describe('GridListComponent — the old Films cards (auroraCards)', () => {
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

    const items = () => [
        {
            id: 1,
            title: 'FR - Dune (2021) 4K HDR',
            rating: '7.8',
            added: addedDaysAgo(2),
        },
        {
            id: 2,
            title: 'EN - Hope Floats (1998)',
            added: addedDaysAgo(2),
            watchState: 'watched' as const,
        },
        {
            id: 3,
            title: 'The Office',
            added: addedDaysAgo(2),
            watchState: 'in-progress' as const,
        },
        { id: 4, title: 'Old Film', added: addedDaysAgo(90) },
    ];
    const render = (aurora: boolean) => {
        fixture.componentRef.setInput('items', items());
        fixture.componentRef.setInput('type', 'vod');
        if (aurora) fixture.componentRef.setInput('auroraCards', true);
        fixture.detectChanges();
        return fixture.debugElement.queryAll(By.css('mat-card'));
    };
    const text = (card: { nativeElement: HTMLElement }, selector: string) =>
        card.nativeElement.querySelector(selector)?.textContent?.trim() ?? null;

    it("leaves IPTVnator's card as it was everywhere else", () => {
        const cards = render(false);
        const host = fixture.nativeElement as HTMLElement;
        expect(host.classList).not.toContain('grid-list--aurora');
        expect(host.querySelector('.grid-card-new')).toBeNull();
        expect(host.querySelector('.grid-card-language')).toBeNull();
        expect(host.querySelector('.grid-card-tags')).toBeNull();
        expect(host.querySelector('.grid-card-seen')).toBeNull();
        expect(host.querySelector('.grid-card-overlay')).toBeNull();
        expect(text(cards[0], '.title')).toBe('FR - Dune (2021) 4K HDR');
        expect(cards[0].nativeElement.getAttribute('title')).toBeNull();
        expect(cards[1].nativeElement.classList).not.toContain(
            'grid-card--seen'
        );
        expect(
            cards[1].nativeElement.querySelector('app-watched-badge')
        ).not.toBeNull();
    });

    it('writes « NOUVEAU », the tags and the language on a new poster', () => {
        const [dune] = render(true);
        expect((fixture.nativeElement as HTMLElement).classList).toContain(
            'grid-list--aurora'
        );
        expect(text(dune, '[data-test-id="grid-card-new"]')).toBe(
            'WORKSPACE.DASHBOARD.NEW_TITLE_BADGE'
        );
        expect(text(dune, '[data-test-id="grid-card-language"]')).toBe('FR');
        const tags = dune.queryAll(By.css('.grid-card-tag'));
        expect(tags.map((tag) => tag.nativeElement.textContent.trim())).toEqual(
            ['4K', 'HDR']
        );
        expect(tags[0].nativeElement.classList).toContain('grid-card-tag');
        expect(tags[0].nativeElement.classList).toContain('grid-card-tag--4k');
        // Under IPTVnator's rating, which keeps its corner.
        expect(
            dune.nativeElement.querySelector('.grid-card-tags').classList
        ).toContain('grid-card-tags--under-rating');
        expect(text(dune, '.rating')).toContain('7.8');
        // As the old card: only the language rides on the poster; the
        // badge, the tags and the veil sit on the card and stay put.
        const poster = dune.nativeElement.querySelector(
            '.card-thumbnail-container'
        );
        expect(poster.querySelector('.grid-card-language')).not.toBeNull();
        for (const layer of [
            '.grid-card-new',
            '.grid-card-tags',
            '.grid-card-overlay',
        ]) {
            expect(poster.querySelector(layer)).toBeNull();
            expect(
                dune.nativeElement.querySelector(`:scope > ${layer}`)
            ).not.toBeNull();
        }
    });

    it('writes the name without its language, the full name kept for the tooltip and assistive tech', () => {
        const [dune, hope] = render(true);
        expect(text(dune, '.title')).toBe('Dune (2021) 4K HDR');
        expect(text(hope, '.title')).toBe('Hope Floats (1998)');
        expect(dune.nativeElement.getAttribute('title')).toBe(
            'FR - Dune (2021) 4K HDR'
        );
        // Each of its words, as the card shows them (« names each card… »).
        expect(dune.nativeElement.getAttribute('aria-label')).toBe(
            'FR Dune (2021) 4K HDR, WORKSPACE.DASHBOARD.NEW_TITLE_BADGE, 4K, HDR, 7.8'
        );
    });

    // 3B-INFOBULLE-NOM-MONTRE (4 Dec 2026): in his exe, 148 cards of 150 in
    // « ACTION » said « FR - Battle of Oslo (2025) » on hover, under the card
    // « La Bataille d'Oslo (2025) ». A renamed card says its shown name first.
    it('names the shown title first in the tooltip of a card TMDB renamed', () => {
        const names = new Map([['FR - Dune (2021) 4K HDR', 'Dune : Partie 1']]);
        setCardTitleTranslator((raw) => names.get(raw));
        try {
            const [dune, hope] = render(true);
            expect(text(dune, '.title')).toBe('Dune : Partie 1 (2021) 4K HDR');
            expect(dune.nativeElement.getAttribute('title')).toBe(
                'Dune : Partie 1 (2021) 4K HDR · FR - Dune (2021) 4K HDR'
            );
            // Not renamed: the provider's full title, as before.
            expect(hope.nativeElement.getAttribute('title')).toBe(
                'EN - Hope Floats (1998)'
            );
        } finally {
            setCardTitleTranslator(null);
        }
    });

    it('keeps the full title in the tooltip without labels or a French name', () => {
        const labels = gridCardLabels({}, 'FR - Dune (2021)', NOW);
        expect(gridCardTooltip('FR - Dune (2021)', null)).toBe(
            'FR - Dune (2021)'
        );
        expect(gridCardTooltip('FR - Dune (2021)', labels)).toBe(
            'FR - Dune (2021)'
        );
    });

    // axe « label-content-name-mismatch » (serious) on Films and Séries (20
    // Nov 2026): a card named « Black Harbor » showed « 8.2 » before it, and a
    // real one « FR », « NOUVEAU » and « 4K » too. A voice user names a card by
    // what is written on it, and a screen reader user heard none of the rest
    // (WCAG 2.5.3): its name says what it shows, the title first — the
    // language and the name, as read under the poster —, then the badge, the
    // tags and the rating. jsdom has no layout: the words are read as axe
    // reads them in Chrome — every text node joined, the icons' ligatures and
    // the visually hidden ones aside —, and the web captures run axe itself.
    it('names each card with what it shows, the title first (axe)', () => {
        const words = (value: string) =>
            value
                .normalize('NFKD')
                .replace(/\p{M}/gu, '')
                .toLowerCase()
                .split(/[^\p{L}\p{N}]+/u)
                .filter(Boolean);
        const read = (cards: { nativeElement: HTMLElement }[]) =>
            cards.map(({ nativeElement: card }) => {
                const walker = document.createTreeWalker(
                    card,
                    NodeFilter.SHOW_TEXT
                );
                let written = '';
                for (
                    let node = walker.nextNode();
                    node;
                    node = walker.nextNode()
                ) {
                    if (
                        !node.parentElement?.closest(
                            '.visually-hidden, .mat-icon, mat-icon'
                        )
                    ) {
                        written += node.textContent ?? '';
                    }
                }
                const shown = words(written);
                const named = words(card.getAttribute('aria-label') ?? '');
                const contained = named.some((_, start) =>
                    shown.every((word, i) => named[start + i] === word)
                );
                return {
                    name: card.getAttribute('aria-label'),
                    contained,
                };
            });

        expect(read(render(false))).toEqual([
            { name: 'FR - Dune (2021) 4K HDR, 7.8', contained: true },
            { name: 'EN - Hope Floats (1998)', contained: true },
            { name: 'The Office', contained: true },
            { name: 'Old Film', contained: true },
        ]);
        expect(read(render(true))).toEqual([
            {
                name: 'FR Dune (2021) 4K HDR, WORKSPACE.DASHBOARD.NEW_TITLE_BADGE, 4K, HDR, 7.8',
                contained: true,
            },
            {
                name: 'EN Hope Floats (1998), XTREAM.WATCHED',
                contained: true,
            },
            { name: 'The Office', contained: true },
            { name: 'Old Film', contained: true },
        ]);
    });

    it('marks a watched title « VU » instead of « NOUVEAU », and fades it', () => {
        const [, hope] = render(true);
        expect(text(hope, '[data-test-id="grid-card-seen"]')).toBe(
            'XTREAM.WATCHED'
        );
        expect(
            drawnIcon(
                hope.nativeElement.querySelector(
                    '[data-test-id="grid-card-seen"] mat-icon'
                )
            )
        ).toEqual(iconDrawing('check'));
        expect(hope.nativeElement.classList).toContain('grid-card--seen');
        expect(hope.nativeElement.querySelector('.grid-card-new')).toBeNull();
        expect(
            hope.nativeElement.querySelector('app-watched-badge')
        ).toBeNull();
    });

    // The old `.cardSeen`'s hint (films.md:477; S2-13): the right click is
    // named only where the page's card menu takes the mark off.
    it('hints « VU » on hover, the right click only where the page says so', () => {
        render(true);
        const badge = () =>
            fixture.debugElement
                .queryAll(By.css('mat-card'))[1]
                .query(By.css('[data-test-id="grid-card-seen"]'));
        expect(badge().injector.get(MatTooltip).message).toBe(
            'WORKSPACE.SEEN_BADGE.HINT'
        );
        fixture.componentRef.setInput(
            'seenHintKey',
            'WORKSPACE.SEEN_BADGE.HINT_MENU'
        );
        fixture.detectChanges();
        expect(badge().injector.get(MatTooltip).message).toBe(
            'WORKSPACE.SEEN_BADGE.HINT_MENU'
        );
    });

    it("keeps IPTVnator's eye on a started series, and no « NOUVEAU »", () => {
        const [, , office] = render(true);
        expect(
            office.nativeElement.querySelector('app-watched-badge')
        ).not.toBeNull();
        expect(office.nativeElement.querySelector('.grid-card-new')).toBeNull();
        expect(
            office.nativeElement.querySelector('.grid-card-language')
        ).toBeNull();
    });

    // The old Series card (series.md, T7b): the badge says where it stands.
    it("writes a started series' place top left, its hint on hover, no eye and no « NOUVEAU »", () => {
        fixture.componentRef.setInput('items', [
            {
                id: 5,
                title: 'FR - The Office (2005)',
                added: addedDaysAgo(2),
                watchState: 'in-progress' as const,
                seriesBadge: { kind: 'episode' as const, code: 'S02E06' },
            },
            {
                id: 6,
                title: 'Lost',
                added: addedDaysAgo(2),
                watchState: 'in-progress' as const,
                seriesBadge: { kind: 'next' as const, code: 'S01E10' },
            },
        ]);
        fixture.componentRef.setInput('type', 'series');
        fixture.componentRef.setInput('auroraCards', true);
        fixture.detectChanges();
        const [office, lost] = fixture.debugElement.queryAll(
            By.css('mat-card')
        );
        const badge = office.query(By.css('[data-test-id="grid-card-series"]'));
        expect(badge.nativeElement.textContent.trim()).toBe('S02E06');
        expect(badge.nativeElement.classList).toContain('grid-card-new');
        expect(badge.injector.get(MatTooltip).message).toBe(
            'WORKSPACE.SERIES_BADGE.EPISODE_HINT'
        );
        // On the card, as « NOUVEAU »: it stays put while the poster lifts.
        expect(
            office.nativeElement.querySelector(
                ':scope > [data-test-id="grid-card-series"]'
            )
        ).not.toBeNull();
        expect(
            office.nativeElement.querySelector('[data-test-id="grid-card-new"]')
        ).toBeNull();
        expect(
            office.nativeElement.querySelector('app-watched-badge')
        ).toBeNull();
        expect(text(lost, '[data-test-id="grid-card-series"]')).toBe(
            'WORKSPACE.SERIES_BADGE.NEXT'
        );
        // Never « VU » on a series.
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="grid-card-seen"]'
            )
        ).toBeNull();
    });

    it('reads the labels again when the same item comes with another title', () => {
        const labels = (
            fixture.componentInstance as unknown as {
                cardLabels(item: object, title: string): { name: string };
            }
        ).cardLabels.bind(fixture.componentInstance);
        const item = { id: 9 };
        const first = labels(item, 'FR - Untitled');
        expect(labels(item, 'FR - Untitled')).toBe(first);
        expect(labels(item, 'FR - Sans titre').name).toBe('Sans titre');
        expect(labels({ id: 9 }, 'FR - Untitled')).not.toBe(first);
    });

    // D798 (the old `titreSansPays`): on Films and Series, the country closing
    // a title stays only where it tells two of the account's titles apart,
    // written in full; until the account is read, every country leaves.
    it('writes the closing country only where it tells two titles apart, in full', () => {
        const account = [
            { id: 1, title: 'FR - Love Island (US) (2019)' },
            { id: 2, title: 'FR - Love Island (GB) (2019)' },
            { id: 3, title: 'FR - Wild Cards (CA) (2024)' },
        ];
        fixture.componentRef.setInput('items', account);
        fixture.componentRef.setInput('type', 'vod');
        fixture.componentRef.setInput('auroraCards', true);
        fixture.componentRef.setInput('countryScope', account);
        fixture.componentRef.setInput('countryLanguage', 'fr');
        fixture.detectChanges();
        const names = () =>
            fixture.debugElement
                .queryAll(By.css('mat-card'))
                .map((card) => text(card, '.title'));
        expect(names()).toEqual([
            'Love Island (États-Unis) (2019)',
            'Love Island (Royaume-Uni) (2019)',
            'Wild Cards (2024)',
        ]);
        fixture.componentRef.setInput('countryLanguage', 'en');
        fixture.detectChanges();
        expect(names()[1]).toBe('Love Island (United Kingdom) (2019)');
        // The account not read yet: no country, as the old app until its list.
        fixture.componentRef.setInput('countryScope', []);
        fixture.detectChanges();
        expect(names()).toEqual([
            'Love Island (2019)',
            'Love Island (2019)',
            'Wild Cards (2024)',
        ]);
        // No account to compare with: as the provider wrote them.
        fixture.componentRef.setInput('countryScope', null);
        fixture.detectChanges();
        expect(names()[0]).toBe('Love Island (US) (2019)');
    });

    it('drops « NOUVEAU » after two weeks, and draws the hover veil on every card', () => {
        const cards = render(true);
        expect(
            cards[3].nativeElement.querySelector('.grid-card-new')
        ).toBeNull();
        for (const card of cards) {
            const veil = card.nativeElement.querySelector('.grid-card-overlay');
            expect(veil?.getAttribute('aria-hidden')).toBe('true');
            expect(
                veil?.querySelector('.grid-card-play .mat-icon')
            ).not.toBeNull();
        }
    });

    // 5-TEL-FILMS-DEFILER-IMAGE-50MS-F1: `grid-list-phone.scss` hid the veil,
    // the star and the tags on a phone held upright, but every card a scroll
    // brought still made them. Not made there; back once the phone is turned.
    it('makes neither the veil, the star nor the tags on a phone held upright', () => {
        let turned = () => undefined;
        const media = {
            matches: true,
            addEventListener: (_type: string, listener: () => undefined) =>
                (turned = listener),
            removeEventListener: () => undefined,
        };
        Object.assign(window, {
            matchMedia: (query: string) =>
                query === PHONE_UPRIGHT_MEDIA
                    ? media
                    : { ...media, matches: false, addEventListener: () => 0 },
        });
        try {
            fixture.destroy();
            fixture = TestBed.createComponent(GridListComponent);
            fixture.componentRef.setInput('favoriteIds', new Set(['1']));
            fixture.componentRef.setInput('listedIds', new Set(['1']));
            const [dune] = render(true);
            fixture.componentRef.setInput('items', [
                { ...items()[0], xtream_id: 1 },
            ]);
            fixture.detectChanges();
            const card = dune.nativeElement as HTMLElement;
            const hidden = [
                '.grid-card-overlay',
                '.grid-card-fav-zone',
                '.grid-card-tags',
            ];
            const made = () => hidden.filter((it) => card.querySelector(it));
            expect(card.isConnected).toBe(true);
            expect(made()).toEqual([]);
            // What the phone shows stays, and the card says the same words.
            expect(text(dune, '.title')).toBe('Dune (2021) 4K HDR');
            expect(text(dune, '.grid-card-language')).toBe('FR');
            expect(text(dune, '.rating')).toContain('7.8');
            expect(text(dune, '.grid-card-new')).toBe(
                'WORKSPACE.DASHBOARD.NEW_TITLE_BADGE'
            );
            const name = card.getAttribute('aria-label');
            expect(name).toContain('4K, HDR');

            media.matches = false;
            turned();
            fixture.detectChanges();
            expect(made()).toEqual(hidden);
            expect(card.getAttribute('aria-label')).toBe(name);
        } finally {
            Reflect.deleteProperty(window, 'matchMedia');
        }
    });

    // R1 (18 Nov 2026): one chevron per card in a plain span — a MatIcon
    // component per card cost 260 DOM mutations before the first page of
    // Films. Same classes as MatIcon gives it, same 22px box; since C99 A it
    // holds the registry's chevron, not the Material Icons font's ligature.
    it('draws the veil chevron in a plain span, not a MatIcon per card', () => {
        const cards = render(true);
        for (const card of cards) {
            const chevron = card.nativeElement.querySelector(
                '.grid-card-play .mat-icon'
            ) as HTMLElement | null;
            expect(chevron?.tagName).toBe('SPAN');
            expect(chevron?.textContent).toBe('');
            expect(drawnIcon(chevron)).toEqual(iconDrawing('chevron_right'));
            expect(chevron?.getAttribute('aria-hidden')).toBe('true');
            expect([...(chevron?.classList ?? [])]).toEqual([
                'mat-icon',
                'notranslate',
                'mat-icon-no-color',
            ]);
            expect(
                card.nativeElement.querySelector('.grid-card-play mat-icon')
            ).toBeNull();
        }
    });
});
