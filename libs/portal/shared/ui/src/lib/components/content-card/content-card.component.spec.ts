import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject } from 'rxjs';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { SettingsStore, TmdbCardPostersService } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { SHEET_PREFETCH_DWELL_MS } from '@iptvnator/ui/components';
import { ContentCardComponent } from './content-card.component';

/** The two badge words, as `fr.json` and `en.json` give them. */
const BADGE_WORDS: Record<string, Record<string, string>> = {
    en: {
        'WORKSPACE.DASHBOARD.TYPE_SERIES': 'Series',
        'WORKSPACE.DASHBOARD.TYPE_LIVE': 'Live',
    },
    fr: {
        'WORKSPACE.DASHBOARD.TYPE_SERIES': 'Série',
        'WORKSPACE.DASHBOARD.TYPE_LIVE': 'Direct',
    },
};

describe('ContentCardComponent', () => {
    let fixture: ComponentFixture<ContentCardComponent>;
    let showCoverTitles: ReturnType<typeof signal<boolean>>;
    /** The accounts the store holds: none unless a test names some. */
    let accounts: ReturnType<typeof signal<PlaylistMeta[]>>;
    let langChange: Subject<unknown>;
    let translate: {
        onLangChange: Subject<unknown>;
        onDefaultLangChange: typeof EMPTY;
        onTranslationChange: typeof EMPTY;
        currentLang: string;
        defaultLang: string;
        instant: (key: string) => string;
    };

    beforeEach(async () => {
        showCoverTitles = signal(false);
        accounts = signal([]);
        langChange = new Subject();
        translate = {
            onLangChange: langChange,
            onDefaultLangChange: EMPTY,
            onTranslationChange: EMPTY,
            currentLang: 'en',
            defaultLang: 'en',
            instant: (key) => BADGE_WORDS[translate.currentLang]?.[key] ?? key,
        };
        await TestBed.configureTestingModule({
            imports: [ContentCardComponent],
            providers: [
                { provide: SettingsStore, useValue: { showCoverTitles } },
                { provide: TranslateService, useValue: translate },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: (selector: unknown) =>
                            selector === selectAllPlaylistsMeta
                                ? accounts
                                : signal(undefined),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(ContentCardComponent);
        fixture.componentRef.setInput('title', 'Blade Runner');
        fixture.componentRef.setInput('posterUrl', 'blade-runner.jpg');
        fixture.componentRef.setInput('type', 'movie');
    });

    const overlay = () =>
        fixture.debugElement.query(By.css('.cover-title-overlay'));
    const info = () => fixture.debugElement.query(By.css('.card-info'));

    it('joins the posters-only wall by default: overlay instead of the info row', () => {
        fixture.detectChanges();

        expect(fixture.nativeElement.classList).toContain(
            'content-card--posters-only'
        );
        expect(info()).toBeNull();
        expect(overlay().nativeElement.textContent.trim()).toBe('Blade Runner');
    });

    it('keeps the info row when the host opts the card out (search results)', () => {
        fixture.componentRef.setInput('allowPostersOnly', false);

        fixture.detectChanges();

        expect(info().nativeElement.textContent).toContain('Blade Runner');
        expect(overlay()).toBeNull();
    });

    it('keeps the info row for live cards whose logos rarely identify them', () => {
        fixture.componentRef.setInput('type', 'live');

        fixture.detectChanges();

        expect(info()).not.toBeNull();
        expect(overlay()).toBeNull();
    });

    it('shows a channel’s logo whole, a poster still fills its card', () => {
        const wrapper = () =>
            fixture.nativeElement.querySelector('.thumbnail-wrapper');
        fixture.detectChanges();
        expect(wrapper().classList).not.toContain('thumbnail-wrapper--channel');

        fixture.componentRef.setInput('type', 'live');
        fixture.detectChanges();
        expect(wrapper().classList).toContain('thumbnail-wrapper--channel');

        // Without a logo, the icon keeps its own ground.
        fixture.componentRef.setInput('posterUrl', undefined);
        fixture.detectChanges();
        expect(wrapper().classList).not.toContain('thumbnail-wrapper--channel');
    });

    it('has no radio card any more — Aurora has no radio', () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): 'radio' is no
        // longer a channel-like type, so it gets no label rule nor icon.
        fixture.componentRef.setInput('type', 'radio');

        fixture.detectChanges();

        expect(overlay()).not.toBeNull();
        expect(fixture.componentInstance.getPlaceholderIcon()).toBe('movie');
    });

    it('pins the overlay open for a missing or broken cover', () => {
        fixture.componentRef.setInput('posterUrl', undefined);
        fixture.componentRef.setInput('showPlaceholder', false);
        fixture.detectChanges();
        expect(overlay().nativeElement.classList).toContain(
            'cover-title-overlay--pinned'
        );

        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.detectChanges();
        expect(overlay().nativeElement.classList).not.toContain(
            'cover-title-overlay--pinned'
        );

        fixture.debugElement
            .query(By.css('.poster'))
            .nativeElement.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        expect(
            fixture.debugElement
                .query(By.css('.poster'))
                .nativeElement.getAttribute('src')
        ).toContain('default-poster.png');
        expect(overlay().nativeElement.classList).toContain(
            'cover-title-overlay--pinned'
        );
    });

    // 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: a search typed letter by letter.
    it('asks for no picture while its host holds it back, and draws no icon in its place', () => {
        const drawn = () =>
            fixture.nativeElement.querySelector('.poster, .poster-placeholder');
        fixture.componentRef.setInput('pictureHeld', true);
        fixture.detectChanges();
        expect(drawn()).toBeNull();

        fixture.componentRef.setInput('pictureHeld', false);
        fixture.detectChanges();
        expect(drawn().getAttribute('src')).toBe('blade-runner.jpg');
    });

    it('gives a new poster URL a fresh chance after a failed one', () => {
        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.detectChanges();
        fixture.debugElement
            .query(By.css('.poster'))
            .nativeElement.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        fixture.componentRef.setInput('posterUrl', 'fixed.jpg');
        fixture.detectChanges();

        expect(
            fixture.debugElement
                .query(By.css('.poster'))
                .nativeElement.getAttribute('src')
        ).toBe('fixed.jpg');
    });

    // Hugo, 20 Dec 2026 at 16:19: a foreign film in the favourites, shown
    // under its French copy, kept an empty poster: its site is dead, TMDB
    // has the same file.
    describe('a poster its site no longer serves', () => {
        const FILE = 'umOllMBRB1zMFMJFRnTlQorApSM.jpg';
        const OWN = `http://dead.test/images/movies/${FILE}`;
        const poster = () =>
            fixture.debugElement
                .query(By.css('.poster'))
                ?.nativeElement.getAttribute('src');
        const breakPoster = async () => {
            fixture.debugElement
                .query(By.css('.poster'))
                .nativeElement.dispatchEvent(new Event('error'));
            fixture.detectChanges();
            // The titles asked of TMDB once this render is over.
            await Promise.resolve();
            await Promise.resolve();
            fixture.detectChanges();
        };

        beforeEach(() => {
            TestBed.inject(TmdbCardPostersService).install({
                enabled: () => true,
                lookUp: async (titles, heard) =>
                    heard(titles.map((title) => [title, '/named.jpg'])),
            });
            fixture.componentRef.setInput('posterUrl', OWN);
        });

        it.each(['movie', 'series'])(
            'draws a %s from TMDB: the same file, then the one of its name, then its icon',
            async (type) => {
                fixture.componentRef.setInput('type', type);
                fixture.detectChanges();
                expect(poster()).toBe(OWN);

                await breakPoster();
                expect(poster()).toBe(
                    `https://image.tmdb.org/t/p/w342/${FILE}`
                );
                await breakPoster();
                expect(poster()).toBe(
                    'https://image.tmdb.org/t/p/w342/named.jpg'
                );
                await breakPoster();
                expect(poster()).toBeUndefined();
                expect(
                    fixture.debugElement.query(By.css('.poster-placeholder'))
                ).not.toBeNull();
            }
        );

        it('asks TMDB nothing for a channel: its logo, then its icon', async () => {
            fixture.componentRef.setInput('type', 'live');
            fixture.detectChanges();

            await breakPoster();

            expect(poster()).toBeUndefined();
        });
    });

    it('renders the info row while titles are enabled', () => {
        showCoverTitles.set(true);

        fixture.detectChanges();

        expect(fixture.nativeElement.classList).not.toContain(
            'content-card--posters-only'
        );
        expect(info().nativeElement.textContent).toContain('Blade Runner');
        expect(overlay()).toBeNull();
    });

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): a film or series card the pointer rests on for 0.15 s asks for
    // its sheet, at once when the main button goes down; a channel never.
    it('asks for the sheet of a film or series card the pointer rests on, never a channel', () => {
        jest.useFakeTimers();
        try {
            fixture.detectChanges();
            const asked: boolean[] = [];
            fixture.componentInstance.cardPrefetch.subscribe(({ urgent }) =>
                asked.push(urgent)
            );
            const card = () =>
                fixture.debugElement.query(By.css('.content-card__activation'))
                    .nativeElement as HTMLElement;

            card().dispatchEvent(new Event('pointerenter'));
            jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS);
            expect(asked).toEqual([false]);
            card().dispatchEvent(new Event('pointerleave'));
            const press = new Event('pointerdown');
            Object.defineProperty(press, 'button', { value: 0 });
            Object.defineProperty(press, 'isPrimary', { value: true });
            card().dispatchEvent(press);
            expect(asked).toEqual([false, true]);
            card().dispatchEvent(new Event('pointerleave'));

            fixture.componentRef.setInput('type', 'live');
            fixture.detectChanges();
            card().dispatchEvent(new Event('pointerenter'));
            jest.advanceTimersByTime(1_000);
            card().dispatchEvent(press);
            expect(asked).toEqual([false, true]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('is a keyboard-activatable button named after the item', () => {
        fixture.detectChanges();
        const clicked = jest.fn();
        fixture.componentInstance.cardClick.subscribe(clicked);
        const card = fixture.debugElement.query(
            By.css('.content-card__activation')
        );

        expect(card.nativeElement.getAttribute('role')).toBe('button');
        expect(card.nativeElement.getAttribute('tabindex')).toBe('0');
        expect(card.nativeElement.getAttribute('aria-label')).toBe(
            'Blade Runner'
        );

        const cardElement = card.nativeElement as HTMLElement;
        cardElement.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        const space = new KeyboardEvent('keydown', {
            key: ' ',
            bubbles: true,
            cancelable: true,
        });
        cardElement.dispatchEvent(space);

        expect(clicked).toHaveBeenCalledTimes(2);
        expect(space.defaultPrevented).toBe(true);
    });

    it('keeps the Remove control outside the card button so its keys never open the item', () => {
        fixture.componentRef.setInput('showRemoveButton', true);
        fixture.componentRef.setInput('removeTooltip', 'Remove from favorites');
        fixture.detectChanges();
        const clicked = jest.fn();
        const removed = jest.fn();
        fixture.componentInstance.cardClick.subscribe(clicked);
        fixture.componentInstance.remove.subscribe(removed);
        const removeButton = fixture.debugElement.query(
            By.css('.remove-button')
        ).nativeElement as HTMLElement;

        // No interactive control nested inside a role="button".
        expect(removeButton.closest('[role="button"]')).toBeNull();
        expect(removeButton.getAttribute('aria-label')).toBe(
            'Remove from favorites'
        );

        removeButton.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        const space = new KeyboardEvent('keydown', {
            key: ' ',
            bubbles: true,
            cancelable: true,
        });
        removeButton.dispatchEvent(space);
        removeButton.click();

        // The button's own activation removes the item; the card must
        // neither open it nor swallow the Space the button relies on.
        expect(clicked).not.toHaveBeenCalled();
        expect(space.defaultPrevented).toBe(false);
        expect(removed).toHaveBeenCalledTimes(1);
    });

    describe("the old app's jaquette (T14 F4, Favourites only)", () => {
        beforeEach(() => {
            fixture.componentRef.setInput('allowPostersOnly', false);
            fixture.componentRef.setInput('showRemoveButton', true);
            fixture.componentRef.setInput(
                'removeTooltip',
                'Remove from favorites'
            );
            fixture.componentRef.setInput('date', Date.UTC(2026, 10, 19));
        });

        const query = (selector: string) =>
            fixture.nativeElement.querySelector(selector) as HTMLElement | null;

        it("stays IPTVnator's card unless asked: the cross, the date, no veil", () => {
            fixture.detectChanges();

            expect(fixture.nativeElement.classList).not.toContain(
                'content-card--aurora'
            );
            // The registry's icon names (C99 A: no icon font, so no ligature text).
            expect(
                query('.remove-button mat-icon')?.getAttribute(
                    'data-mat-icon-name'
                )
            ).toBe('close');
            expect(query('.content-card__fav')).toBeNull();
            expect(query('.content-card__veil')).toBeNull();
            expect(query('.date-info')).not.toBeNull();
        });

        it("draws the star in Remove's place, with its name and its click, the veil and no date", () => {
            fixture.componentRef.setInput('aurora', true);
            fixture.detectChanges();
            const removed = jest.fn();
            const clicked = jest.fn();
            fixture.componentInstance.remove.subscribe(removed);
            fixture.componentInstance.cardClick.subscribe(clicked);

            expect(fixture.nativeElement.classList).toContain(
                'content-card--aurora'
            );
            const star = query('.content-card__fav');
            expect(star?.classList).toContain('remove-button');
            expect(star?.textContent?.trim()).toBe('');
            expect(
                star
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('star');
            expect(star?.getAttribute('aria-label')).toBe(
                'Remove from favorites'
            );
            expect(star?.closest('[role="button"]')).toBeNull();
            // Bottom left of the poster, as on Films (C94 A): in a zone the
            // poster's size, the card's own child.
            expect(star?.parentElement?.classList).toContain(
                'content-card__fav-zone'
            );
            expect(star?.parentElement?.parentElement?.classList).toContain(
                'content-card'
            );
            expect(
                query(
                    '.content-card__veil .content-card__play mat-icon'
                )?.getAttribute('data-mat-icon-name')
            ).toBe('chevron_right');
            expect(query('.date-info')).toBeNull();

            star?.click();
            expect(removed).toHaveBeenCalledTimes(1);
            expect(clicked).not.toHaveBeenCalled();
        });

        it('draws a lit bookmark there instead on a title of one of his lists (idea 122)', () => {
            fixture.componentRef.setInput('aurora', true);
            fixture.componentRef.setInput('removeIcon', 'bookmark');
            fixture.detectChanges();
            expect(
                query('.content-card__fav mat-icon')?.getAttribute(
                    'data-mat-icon-name'
                )
            ).toBe('bookmark');
        });

        it('keeps the catalog status of an unavailable title, without the veil', () => {
            fixture.componentRef.setInput('aurora', true);
            fixture.componentRef.setInput('disabled', true);
            fixture.componentRef.setInput(
                'statusLabel',
                'Not in the current catalog'
            );
            fixture.detectChanges();

            expect(
                query('[data-testid="favorite-catalog-status"]')?.textContent
            ).toContain('Not in the current catalog');
            expect(query('.content-card__veil')).toBeNull();
        });
    });

    // Seen by the 5 in global search on 22 Nov 2026 at 00:09: « FR - Dune
    // (2021) » where Films writes « Dune (2021) » under a poster framed
    // « FR » — the old search and favourite cards did too (`MediaCard.tsx:318`).
    describe('a name written as Films writes it', () => {
        const name = () =>
            (
                fixture.nativeElement.querySelector(
                    '.card-info h3'
                ) as HTMLElement
            ).textContent?.trim();
        const frame = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="content-card-language"]'
            ) as HTMLElement | null;
        const activation = () =>
            fixture.nativeElement.querySelector(
                '.content-card__activation'
            ) as HTMLElement;

        beforeEach(() => {
            fixture.componentRef.setInput('allowPostersOnly', false);
        });

        it('frames a film’s language on its poster and keeps the year in its name', () => {
            fixture.componentRef.setInput('title', 'FR - Dune (2021)');
            fixture.detectChanges();

            expect(name()).toBe('Dune (2021)');
            expect(frame()?.textContent?.trim()).toBe('FR');
            expect(frame()?.getAttribute('aria-hidden')).toBe('true');
            expect(frame()?.parentElement?.classList).toContain(
                'thumbnail-wrapper'
            );
            // Its accessible name keeps the provider's, the name shown in it.
            expect(activation().getAttribute('aria-label')).toBe(
                'FR - Dune (2021)'
            );
        });

        it('does the same for a series', () => {
            fixture.componentRef.setInput('type', 'series');
            fixture.componentRef.setInput('title', 'EN - Severance');
            fixture.detectChanges();

            expect(name()).toBe('Severance');
            expect(frame()?.textContent?.trim()).toBe('EN');
        });

        it('draws no frame for a name without a language', () => {
            fixture.detectChanges();

            expect(name()).toBe('Blade Runner');
            expect(frame()).toBeNull();
        });

        it('keeps a channel’s name whole, with no frame', () => {
            fixture.componentRef.setInput('type', 'live');
            fixture.componentRef.setInput('title', 'FR - TF1 HD');
            fixture.detectChanges();

            expect(name()).toBe('FR - TF1 HD');
            expect(frame()).toBeNull();
        });

        // Idea 7 (C104 A): in global search and Favourites, a channel's
        // name reads as its tile in Direct, without the provider's frames.
        it('writes a channel’s name without its frames', () => {
            fixture.componentRef.setInput('type', 'live');
            fixture.componentRef.setInput('title', 'FR - TF1 FHD ◉');
            fixture.detectChanges();
            expect(name()).toBe('FR - TF1 FHD');

            fixture.componentRef.setInput('title', '##### INFO HEVC #####');
            fixture.detectChanges();
            expect(name()).toBe('INFO HEVC');
            expect(activation().getAttribute('aria-label')).toBe(
                '##### INFO HEVC #####'
            );
        });

        it('keeps the whole name in the posters-only caption, as Films does', () => {
            fixture.componentRef.setInput('allowPostersOnly', true);
            fixture.componentRef.setInput('title', 'FR - Dune (2021)');
            fixture.detectChanges();

            expect(overlay().nativeElement.textContent.trim()).toBe(
                'FR - Dune (2021)'
            );
            expect(frame()?.textContent?.trim()).toBe('FR');
        });

        // Seen by the 5 on 22 Nov 2026 at 01:40, global search « Dune »:
        // « Dans l'ombre des dunes (2022) », of « VOD - RÉCEMMENT AJOUTER [FR] »,
        // had no « FR » where Films frames one (`gridCardLabels`, D1202).
        describe('a name without a language, its category’s instead', () => {
            const CATEGORIES: Record<string, Record<string, string>> = {
                'acc-1|movies': {
                    '7': 'VOD - RÉCEMMENT AJOUTER [FR]',
                    '8': 'VOD | Drame',
                },
                'acc-1|series': { '9': 'FR - Séries policières' },
            };
            let reads: string[];

            beforeEach(() => {
                reads = [];
                accounts.set([
                    {
                        _id: 'acc-1',
                        serverUrl: 'http://provider.invalid',
                        updateDate: 1,
                    } as PlaylistMeta,
                    { _id: 'm3u-1', updateDate: 1 } as PlaylistMeta,
                ]);
                Object.assign(window, {
                    electron: {
                        dbGetAllCategories: (account: string, kind: string) => {
                            reads.push(`${account}|${kind}`);
                            return Promise.resolve(
                                Object.entries(
                                    CATEGORIES[`${account}|${kind}`] ?? {}
                                ).map(([id, name]) => ({
                                    id: Number(id),
                                    name,
                                }))
                            );
                        },
                    },
                });
            });

            afterEach(() => {
                delete (window as { electron?: unknown }).electron;
            });

            const show = async (
                title: string,
                category: string | number | null,
                type = 'movie',
                account: string | null = 'acc-1'
            ) => {
                fixture = TestBed.createComponent(ContentCardComponent);
                fixture.componentRef.setInput('allowPostersOnly', false);
                fixture.componentRef.setInput('title', title);
                fixture.componentRef.setInput('type', type);
                fixture.componentRef.setInput('playlistId', account);
                fixture.componentRef.setInput('categoryId', category);
                fixture.detectChanges();
                await fixture.whenStable();
                fixture.detectChanges();
            };

            it('frames the language its category names', async () => {
                await show('Dans l’ombre des dunes (2022)', 7);

                expect(name()).toBe('Dans l’ombre des dunes (2022)');
                expect(frame()?.textContent?.trim()).toBe('FR');
                expect(reads).toEqual(['acc-1|movies']);
            });

            it('reads a series’ categories for a series', async () => {
                await show('The Night Agent', '9', 'series');

                expect(frame()?.textContent?.trim()).toBe('FR');
                expect(reads).toEqual(['acc-1|series']);
            });

            it('frames nothing for a category that names no language', async () => {
                await show('Le Samouraï', 8);

                expect(frame()).toBeNull();
            });

            it('keeps the language its name tells, without reading a category', async () => {
                await show('EN - Dune (2021)', 7);

                expect(frame()?.textContent?.trim()).toBe('EN');
                expect(reads).toEqual([]);
            });

            it('reads nothing for a channel, a playlist or a title without its category', async () => {
                await show('TF1 HD', 7, 'live');
                expect(frame()).toBeNull();
                await show('Le Samouraï', 7, 'movie', 'm3u-1');
                expect(frame()).toBeNull();
                await show('Le Samouraï', 7, 'movie', null);
                expect(frame()).toBeNull();
                await show('Le Samouraï', null);
                expect(frame()).toBeNull();

                expect(reads).toEqual([]);
            });
        });
    });

    // #25 of window 5 (seen in the app on 21 Nov 2026 at 01:53, global search
    // « Allen »): the badge read the raw type, « MOVIE » / « SERIES » in a
    // French app. The old app (`recherche.md:54-57`) marked a series and left
    // a film bare.
    describe('the type badge, in the language shown', () => {
        const badge = () =>
            fixture.nativeElement.querySelector(
                '.type-badge'
            ) as HTMLElement | null;

        beforeEach(() => {
            translate.currentLang = 'fr';
        });

        it('names a series « Série » and a channel « Direct », coloured by its type', () => {
            fixture.componentRef.setInput('type', 'series');
            fixture.detectChanges();
            expect(badge()?.textContent?.trim()).toBe('Série');
            expect(badge()?.classList).toContain('series');

            fixture.componentRef.setInput('type', 'live');
            fixture.detectChanges();
            expect(badge()?.textContent?.trim()).toBe('Direct');
            expect(badge()?.classList).toContain('live');
        });

        it('leaves a film bare, as the old app did', () => {
            fixture.detectChanges();

            expect(badge()).toBeNull();
        });

        it('follows the language switched in Settings', () => {
            fixture.componentRef.setInput('type', 'series');
            fixture.detectChanges();

            translate.currentLang = 'en';
            langChange.next({ lang: 'en' });
            fixture.detectChanges();

            expect(badge()?.textContent?.trim()).toBe('Series');
        });

        it('stays off where the host turns it off', () => {
            fixture.componentRef.setInput('type', 'series');
            fixture.componentRef.setInput('showTypeBadge', false);
            fixture.detectChanges();

            expect(badge()).toBeNull();
        });
    });
});
