import { OverlayContainer } from '@angular/cdk/overlay';
import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import {
    TranslateModule,
    TranslatePipe,
    TranslateService,
} from '@ngx-translate/core';
import {
    AgeRatingChipComponent,
    CastCrewRowComponent,
    DetailActionButtonComponent,
    DetailActionsTemplateDirective,
    DetailCreditsComponent,
    DetailCreditsTemplateDirective,
    DetailIconButtonComponent,
    DetailMetaTemplateDirective,
    DetailTagsTemplateDirective,
    DetailTitleSuffixTemplateDirective,
    MetaChipComponent,
    PortalDetailShellComponent,
    SheetPrefetchDirective,
    SimilarRailComponent,
    TrailerDialogService,
    VodMoreMenuComponent,
} from '@iptvnator/ui/components';
import {
    CrossPortalSimilarService,
    DownloadItem,
    DownloadsService,
    SettingsStore,
} from '@iptvnator/services';
import {
    VideoPlayer,
    VodDetailsItem,
    createStalkerVodItem,
} from '@iptvnator/shared/interfaces';
import type { VodDetailsComponent as VodDetailsComponentInstance } from './vod-details.component';

/**
 * Stand-in for the inline player. The real one imports
 * `WebPlayerViewComponent`, which drags the HTML5 player and the
 * embedded-MPV bridge into this suite and instantiates that whole tree on
 * every `createComponent`. These specs only assert what the host *hands* the
 * player, so mirroring the selector and the template's bindings is enough —
 * and it keeps the per-test budget clear of Jest's timeout on slower CI
 * hardware.
 */
@Component({
    selector: 'app-portal-inline-player',
    template: '<div data-test-id="stub-portal-inline-player"></div>',
})
class StubPortalInlinePlayerComponent {
    readonly playbackSessionKey = input<string>('');
    readonly playback = input<unknown>(null);
    readonly overview = input<string | null>(null);
    readonly year = input<string | null>(null);
    readonly hearTime = input<unknown>(null);
    readonly closed = output<void>();
    readonly backClicked = output<void>();
    readonly streamUrlCopied = output<void>();
}

// The factory's own type (`StalkerVodItem`): the `const` it replaced was
// narrowed to it on its declaration, which a `let` set later is not.
let STALKER_VOD: ReturnType<typeof createStalkerVodItem>;
beforeEach(() => {
    STALKER_VOD = createStalkerVodItem(
        {
            id: '42',
            cmd: '/media/file_42.mpg',
            info: {
                name: 'Catalog Movie',
                movie_image: '',
                description: 'A movie from a Stalker portal',
                actors: '',
                director: '',
                releasedate: '2026-01-02',
                genre: 'Drama',
                rating_imdb: '',
                rating_kinopoisk: '',
            },
        },
        'stalker-1'
    );
});

describe('VodDetailsComponent offline playback', () => {
    let VodDetailsComponent: typeof import('./vod-details.component').VodDetailsComponent;
    let fixture: ComponentFixture<VodDetailsComponentInstance>;
    let downloads: ReturnType<typeof signal<DownloadItem[]>>;
    let playDownload: jest.Mock;
    let playClicked: jest.Mock;
    let resumeClicked: jest.Mock;
    let trailerBackdrop: ReturnType<typeof signal<boolean | undefined>>;

    const matchingDownload = (
        xtreamId: number,
        playlistId: string,
        contentType: 'vod' | 'episode'
    ) =>
        downloads().find(
            (download) =>
                download.xtreamId === xtreamId &&
                download.playlistId === playlistId &&
                download.contentType === contentType
        );

    const buttonText = (button: HTMLButtonElement): string =>
        button.textContent?.replace(/\s+/g, ' ').trim() ?? '';

    const byTestId = (testId: string): HTMLButtonElement | null =>
        fixture.nativeElement.querySelector(
            `[data-testid="${testId}"]`
        ) as HTMLButtonElement | null;

    const primaryButton = (): HTMLButtonElement => {
        const button = byTestId('vod-primary-action');
        expect(button).not.toBeNull();
        return button as HTMLButtonElement;
    };

    const providerPlayButton = (): HTMLButtonElement | null =>
        byTestId('vod-play-provider');

    /** Opens the "…" menu and returns its "Start over" row, if offered. */
    const openStartOver = async (): Promise<HTMLButtonElement | null> => {
        const trigger = byTestId('vod-more-menu');
        expect(trigger).not.toBeNull();
        trigger?.click();
        fixture.detectChanges();
        await fixture.whenStable();
        return TestBed.inject(OverlayContainer)
            .getContainerElement()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="vod-menu-start-over"]'
            );
    };

    const closeMenu = async (): Promise<void> => {
        document.querySelector<HTMLElement>('.cdk-overlay-backdrop')?.click();
        fixture.detectChanges();
        await fixture.whenStable();
    };

    const render = async ({
        item = STALKER_VOD,
        playbackPosition = null,
        providerOnly = false,
        isWatched = false,
    }: {
        item?: VodDetailsItem;
        playbackPosition?: number | null;
        providerOnly?: boolean;
        isWatched?: boolean;
    } = {}) => {
        fixture = TestBed.createComponent(VodDetailsComponent);
        fixture.componentRef.setInput('item', item);
        fixture.componentRef.setInput(
            'playbackSessionKey',
            'stalker-host-owned-key'
        );
        fixture.componentRef.setInput('playbackPosition', playbackPosition);
        fixture.componentRef.setInput('providerOnly', providerOnly);
        fixture.componentRef.setInput('isWatched', isWatched);
        playClicked = jest.fn();
        resumeClicked = jest.fn();
        fixture.componentInstance.playClicked.subscribe(playClicked);
        fixture.componentInstance.resumeClicked.subscribe(resumeClicked);
        await fixture.whenStable();
    };

    it('passes the host-owned session key and listener unchanged to inline playback', async () => {
        await render();
        const hearInlineTime = jest.fn();
        fixture.componentRef.setInput('hearInlineTime', hearInlineTime);
        fixture.componentRef.setInput('inlinePlayback', {
            streamUrl: 'https://portal.example/movie.mp4',
            title: 'Catalog Movie',
        });
        fixture.detectChanges();

        const inlinePlayer = fixture.debugElement.query(
            By.css('app-portal-inline-player')
        ).componentInstance as {
            playbackSessionKey(): string;
            hearTime(): unknown;
        };
        expect(inlinePlayer.playbackSessionKey()).toBe(
            'stalker-host-owned-key'
        );
        expect(inlinePlayer.hearTime()).toBe(hearInlineTime);
    });

    // Window 4's « Tu regardes » (idea 24, c938a8c80): the pause screen
    // recalls the film's summary and its year, as the sheet reads them.
    it('hands the inline player the summary and the year for its pause screen', async () => {
        await render();
        fixture.componentRef.setInput('inlinePlayback', {
            streamUrl: 'https://portal.example/movie.mp4',
            title: 'Catalog Movie',
        });
        fixture.detectChanges();

        const player = () =>
            fixture.debugElement.query(By.css('app-portal-inline-player'))
                .componentInstance as StubPortalInlinePlayerComponent;
        expect(player().overview()).toBe('A movie from a Stalker portal');
        expect(player().year()).toBe('2026');

        // A provider's stand-ins say nothing.
        fixture.componentRef.setInput(
            'item',
            createStalkerVodItem(
                {
                    id: '43',
                    cmd: '/media/file_43.mpg',
                    info: {
                        name: 'Placeholder Movie',
                        movie_image: '',
                        description: 'N/A',
                        actors: '',
                        director: '',
                        releasedate: 'N/A',
                        genre: '',
                        rating_imdb: '',
                        rating_kinopoisk: '',
                    },
                },
                'stalker-1'
            )
        );
        fixture.detectChanges();
        expect(player().overview()).toBeNull();
        expect(player().year()).toBeNull();
    });

    const completeDownload = (
        fileAvailability: DownloadItem['fileAvailability'] = 'available'
    ) => {
        downloads.set([
            {
                id: 7,
                playlistId: 'stalker-1',
                xtreamId: 42,
                contentType: 'vod',
                title: 'Catalog Movie',
                url: 'https://portal.example/movie.mp4',
                filePath: '/downloads/movie.mp4',
                fileAvailability,
                status: 'completed',
            },
        ]);
    };

    beforeAll(async () => {
        ({ VodDetailsComponent } = await import('./vod-details.component'));
    });

    beforeEach(async () => {
        downloads = signal<DownloadItem[]>([]);
        playDownload = jest.fn().mockResolvedValue({ success: true });
        trailerBackdrop = signal<boolean | undefined>(undefined);

        await TestBed.configureTestingModule({
            imports: [VodDetailsComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: DownloadsService,
                    useValue: {
                        downloads,
                        isAvailable: signal(true),
                        isDownloaded: jest.fn(
                            (
                                xtreamId: number,
                                playlistId: string,
                                contentType: 'vod' | 'episode'
                            ) =>
                                matchingDownload(
                                    xtreamId,
                                    playlistId,
                                    contentType
                                )?.status === 'completed' &&
                                matchingDownload(
                                    xtreamId,
                                    playlistId,
                                    contentType
                                )?.fileAvailability !== 'missing'
                        ),
                        isDownloading: jest.fn(() => false),
                        isPaused: jest.fn(() => false),
                        // The « ⋯ »'s disk rows (S2-15) read the row itself.
                        getDownloadByContent: jest.fn(matchingDownload),
                        getDownloadedFilePath: jest.fn(
                            (
                                xtreamId: number,
                                playlistId: string,
                                contentType: 'vod' | 'episode'
                            ) => {
                                const item = matchingDownload(
                                    xtreamId,
                                    playlistId,
                                    contentType
                                );
                                return item?.status === 'completed' &&
                                    item.fileAvailability !== 'missing'
                                    ? item.filePath
                                    : undefined;
                            }
                        ),
                        playDownload,
                        resumeDownloadByContent: jest.fn(),
                    },
                },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: false,
                        matchRecommendations: jest.fn().mockResolvedValue([]),
                        buildLink: jest.fn(),
                        visible: <T>(items: T[]) => items,
                    },
                },
                // TRAP (3R-LECTEURS-HTML5-SEUL-F5): no PORTAL_EXTERNAL_PLAYBACK
                // here — a sheet that injects the MPV/VLC session service again
                // fails every test with a NullInjectorError.
                {
                    provide: SettingsStore,
                    useValue: {
                        player: signal(VideoPlayer.Html5Player),
                        language: signal('en'),
                        ageRatingCountry: signal('auto'),
                        detailTrailerBackdrop: trailerBackdrop,
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        navigate: jest.fn(),
                    },
                },
            ],
        })
            .overrideComponent(VodDetailsComponent, {
                // Same import list the component declares, with the inline
                // player swapped for the stub above.
                set: {
                    imports: [
                        AgeRatingChipComponent,
                        CastCrewRowComponent,
                        DetailActionButtonComponent,
                        DetailActionsTemplateDirective,
                        DetailCreditsComponent,
                        DetailCreditsTemplateDirective,
                        DetailIconButtonComponent,
                        DetailMetaTemplateDirective,
                        DetailTagsTemplateDirective,
                        DetailTitleSuffixTemplateDirective,
                        MetaChipComponent,
                        PortalDetailShellComponent,
                        SheetPrefetchDirective,
                        SimilarRailComponent,
                        VodMoreMenuComponent,
                        StubPortalInlinePlayerComponent,
                        TranslatePipe,
                    ],
                },
            })
            .compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            XTREAM: {
                PLAY: 'Play',
                RESUME: 'Resume',
                RESTART: 'Restart',
                MARK_WATCHED: 'Mark as Watched',
                MARK_UNWATCHED: 'Mark as Unwatched',
            },
            WORKSPACE: { DASHBOARD: { HERO_CONTINUE: 'Continue' } },
            PORTALS: {
                ADD_TO_FAVORITES: 'Add to favorites',
                REMOVE_FROM_FAVORITES: 'Remove from favorites',
                MULTI_SOURCE: {
                    PLAY_FROM_SOURCE: 'Play from this source',
                },
                DETAIL: {
                    CREDITS_DIRECTION: 'Directed by: {{names}}',
                    CREDITS_CAST: 'Starring: {{names}}',
                    DURATION_CHIP_HOURS_MINUTES: '{{hours}} h {{minutes}}',
                },
            },
            DOWNLOADS: {
                DOWNLOAD: 'Download',
                PLAY_LOCAL: 'Play Local',
                RESUME: 'Resume download',
                OFFLINE: 'Offline',
                STATUS: {
                    DOWNLOADING: 'Downloading',
                },
            },
        });
        translate.use('en');
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it.each(['0042', 'movie-42', ' 0042 '])(
        'preserves the provider string ID %s in correction identities',
        async (id) => {
            await render({
                item: {
                    ...STALKER_VOD,
                    data: { ...STALKER_VOD.data, id },
                },
            });
            expect(fixture.componentInstance.tmdbMatch()?.identity.itemId).toBe(
                id.trim()
            );
        }
    );

    // Point D of task 17 (Hugo, 17 Nov 2026 at 14:31: « Faudrait voir si
    // chaque option fait vraiment le truc demande »): Settings ▸ « Lire les
    // bandes-annonces en fond des détails » is the only thing that puts the
    // trailer behind the movie hero; the Trailer button keeps it either way.
    it('plays the movie trailer behind the hero only while its setting is on', async () => {
        await render({
            item: createStalkerVodItem(
                {
                    id: '44',
                    cmd: '/media/file_44.mpg',
                    // The portal's required fields, blank: only the TMDB
                    // trailer matters here.
                    info: {
                        name: 'Le Prénom',
                        movie_image: '',
                        description: '',
                        actors: '',
                        director: '',
                        releasedate: '',
                        genre: '',
                        rating_imdb: '',
                        rating_kinopoisk: '',
                        tmdb_trailer: 'dQw4w9WgXcQ',
                    },
                },
                'stalker-1'
            ),
        });
        const hero = fixture.componentInstance;
        const trailer = hero.trailerEmbedUrl();
        expect(trailer).toContain('dQw4w9WgXcQ');

        // Off by default (unset), and off when unticked.
        expect(hero.trailerBackdropUrl()).toBeNull();
        trailerBackdrop.set(false);
        expect(hero.trailerBackdropUrl()).toBeNull();

        trailerBackdrop.set(true);
        expect(hero.trailerBackdropUrl()).toBe(trailer);

        trailerBackdrop.set(false);
        expect(hero.trailerBackdropUrl()).toBeNull();
        expect(hero.trailerEmbedUrl()).toBe(trailer);

        // 5-BANDE-ANNONCE-DES-LE-SURVOL-F3 (24 Dec 2026): ready once the
        // pointer rests on its button.
        const prepare = jest
            .spyOn(TestBed.inject(TrailerDialogService), 'prepare')
            .mockImplementation();
        const button = byTestId('vod-trailer')?.closest(
            'app-detail-action-button'
        ) as HTMLElement;
        const rest = () => new Promise((resolve) => setTimeout(resolve, 200));
        const press = () =>
            button.dispatchEvent(
                Object.assign(new Event('pointerdown'), {
                    button: 0,
                    isPrimary: true,
                    pointerType: 'mouse',
                })
            );
        // Pressed at once: the modal's own player starts by itself.
        button.dispatchEvent(new Event('pointerenter'));
        press();
        await rest();
        expect(prepare).not.toHaveBeenCalled();
        button.dispatchEvent(new Event('pointerleave'));

        button.dispatchEvent(new Event('pointerenter'));
        expect(prepare).not.toHaveBeenCalled();
        await rest();
        press();
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(prepare).toHaveBeenCalledWith({
            embedUrl: expect.stringContaining('dQw4w9WgXcQ'),
            title: 'Le Prénom',
            year: undefined,
        });
    });

    it('scopes embedded Stalker series corrections as TV even before enrichment', async () => {
        await render();
        fixture.componentRef.setInput('item', {
            ...STALKER_VOD,
            data: { ...STALKER_VOD.data, series: [1, 2] },
        });
        fixture.detectChanges();
        expect(fixture.componentInstance.tmdbMatch()?.identity).toEqual({
            provider: 'stalker',
            catalog: 'vod',
            playlistId: 'stalker-1',
            mediaType: 'tv',
            itemId: '42',
            // C204 d: the provider's name, kept for every copy.
            title: 'Catalog Movie',
        });
    });

    // The Xtream movie sheet's places (fiche-film.md:396-420), the revue of
    // 23 Nov 2026: the Stalker sheet kept IPTVnator's own.
    describe("the old Aurora's movie sheet", () => {
        let SHEET: ReturnType<typeof createStalkerVodItem>;
        beforeEach(() => {
            SHEET = createStalkerVodItem(
                {
                    id: '45',
                    cmd: '/media/file_45.mpg',
                    info: {
                        name: 'FR - Catalog Movie (2026)',
                        movie_image: '',
                        description: 'A movie from a Stalker portal',
                        actors: 'Mara Venn, Elias Shore',
                        director: 'Nadia Rook',
                        releasedate: '2026-01-02',
                        genre: 'Drama, Thriller',
                        rating_imdb: '7.455',
                        rating_kinopoisk: '7.128',
                        tmdb_countries: [{ code: 'IT', name: 'Italy' }],
                    },
                },
                'stalker-1'
            );
        });
        const text = (selector: string): string =>
            (
                fixture.nativeElement.querySelector(selector) as HTMLElement
            )?.textContent
                ?.replace(/\s+/g, ' ')
                .trim() ?? '';
        const all = (selector: string): string[] =>
            Array.from(
                fixture.nativeElement.querySelectorAll(
                    selector
                ) as NodeListOf<HTMLElement>
            ).map((element) =>
                (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            );

        it('puts the language in its chip and the year beside the title', async () => {
            await render({ item: SHEET });

            expect(text('.details__title')).toBe('Catalog Movie');
            expect(text('.details__heading')).toBe('Catalog Movie (2026)');
            expect(text('[data-test-id="detail-language"]')).toBe('FR');
        });

        it('reads the chips in the old order, without the year', async () => {
            await render({ item: SHEET });
            // A portal's film has no length of its own: the saved one.
            fixture.componentRef.setInput('playbackDurationSeconds', 6720);
            fixture.detectChanges();

            expect(all('.details__tags app-meta-chip')).toEqual([
                'FR',
                'Drama, Thriller',
                '★ 7.5',
                '1 h 52',
                'Italy',
            ]);
        });

        // C169 b (Hugo, 28 Nov 2026): Discover left the app, so the year, the
        // TMDB genres and the countries — once buttons that opened it — stay
        // plain text.
        it('keeps the year, the genres and the countries as text, opening no page', async () => {
            const data = SHEET.data;
            await render({
                item: createStalkerVodItem(
                    {
                        ...data,
                        info: {
                            ...data.info,
                            tmdb_genres: [{ id: 18, name: 'Drama' }],
                        },
                    },
                    'stalker-1'
                ),
            });

            expect(text('[data-test-id="detail-year"]')).toBe('(2026)');
            expect(all('.details__tags app-meta-chip')).toEqual(
                expect.arrayContaining(['Drama', 'Italy'])
            );
            const buttons = all(
                '.details__heading button, .details__tags button'
            );
            expect(
                buttons.filter((label) =>
                    ['2026', 'Drama', 'Italy'].includes(label)
                )
            ).toEqual([]);
        });

        it('says « Play » alone, the duration being its chip', async () => {
            await render({ item: SHEET });

            fixture.componentRef.setInput('playbackDurationSeconds', 6720);
            fixture.detectChanges();

            expect(buttonText(primaryButton())).toBe('Play');
        });

        it('credits the film under its summary, Kinopoisk staying after the buttons', async () => {
            await render({ item: SHEET });

            expect(text('.details__credits')).toContain('Nadia Rook');
            expect(text('.details__credits')).toContain('Mara Venn');
            expect(text('.details__meta')).not.toContain('Nadia Rook');
            // To one decimal, as the « ★ » is.
            expect(text('.details__meta-item .value')).toBe('7.1');
        });

        it('lines up Play, the trailer, Download in words, the star, watched, then ⋯', async () => {
            await render({ item: SHEET });

            const row = Array.from(
                fixture.nativeElement.querySelectorAll(
                    '.action-buttons [data-testid]'
                ) as NodeListOf<HTMLElement>
            ).map((element) => element.dataset['testid']);
            expect(row).toEqual([
                'vod-primary-action',
                'vod-trailer',
                'vod-download-start',
                'vod-favorite-toggle',
                'vod-watched-toggle',
                'vod-more-menu',
            ]);
            expect(
                buttonText(byTestId('vod-download-start') as HTMLButtonElement)
            ).toBe('Download');

            // 3.57: a film without a trailer has it looked for on YouTube, by
            // the title and the year the sheet shows.
            const show = jest
                .spyOn(TestBed.inject(TrailerDialogService), 'show')
                .mockImplementation();
            byTestId('vod-trailer')?.click();
            expect(show).toHaveBeenCalledWith({
                embedUrl: null,
                title: 'Catalog Movie',
                year: '2026',
            });
        });

        it('draws the favorite as a star, full once it is one', async () => {
            await render({ item: SHEET });
            const icon = () =>
                byTestId('vod-favorite-toggle')
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name');

            expect(icon()).toBe('star_border');
            fixture.componentRef.setInput('isFavorite', true);
            fixture.detectChanges();
            expect(icon()).toBe('star');
        });

        it('makes the star beat for 220 ms when it is pressed', async () => {
            await render({ item: SHEET });
            const toggled = jest.fn();
            fixture.componentInstance.favoriteToggled.subscribe(toggled);
            const beats = () =>
                byTestId('vod-favorite-toggle')?.classList.contains(
                    'is-pulsing'
                );

            jest.useFakeTimers();
            try {
                byTestId('vod-favorite-toggle')?.click();
                fixture.detectChanges();
                expect(toggled).toHaveBeenCalledWith({
                    item: SHEET,
                    isFavorite: true,
                });
                expect(beats()).toBe(true);

                jest.advanceTimersByTime(220);
                fixture.detectChanges();
                expect(beats()).toBe(false);
            } finally {
                jest.useRealTimers();
            }
        });

        it('lists the similar titles before the cast', async () => {
            await render({ item: SHEET });

            const extras = Array.from(
                (
                    fixture.nativeElement.querySelector(
                        '[detail-extras]'
                    ) as HTMLElement
                ).children
            ).map((element) => element.tagName.toLowerCase());
            expect(extras).toEqual(['app-similar-rail', 'app-cast-crew-row']);
        });
    });

    it('renders no provider stand-ins in the hero or the About block', async () => {
        await render({
            item: createStalkerVodItem(
                {
                    id: '43',
                    cmd: '/media/file_43.mpg',
                    info: {
                        name: 'Placeholder Movie',
                        o_name: 'N/A',
                        movie_image: 'N/A',
                        description: 'N/A',
                        actors: 'N/A',
                        director: 'N/A',
                        releasedate: 'N/A',
                        genre: '-',
                        rating_imdb: 'N/A',
                        rating_kinopoisk: '0',
                    },
                },
                'stalker-1'
            ),
        });
        // Watch state stamps the same templates into the About block
        fixture.componentRef.setInput('inlinePlayback', {
            streamUrl: 'https://portal.example/movie.mp4',
            title: 'Placeholder Movie',
        });
        fixture.detectChanges();

        const text = fixture.nativeElement.textContent as string;
        expect(text).toContain('Placeholder Movie');
        expect(text).not.toMatch(/N\/A/i);
        expect(text).not.toContain('⭐');
        expect(
            fixture.nativeElement.querySelectorAll(
                '.details__tag:not(.details__tag--clickable), .details__meta-item'
            ).length
        ).toBe(0);
    });

    it('renders Offline and plays a completed download from the primary action', async () => {
        completeDownload();
        await render();

        expect(fixture.nativeElement.textContent).toContain('Offline');
        expect(buttonText(primaryButton())).toContain('Play Local');

        primaryButton().click();
        await fixture.whenStable();

        expect(playDownload).toHaveBeenCalledWith('/downloads/movie.mp4');
        expect(playClicked).not.toHaveBeenCalled();
        expect(resumeClicked).not.toHaveBeenCalled();
    });

    it('keeps a missing completed file on provider playback', async () => {
        completeDownload('missing');
        await render();

        expect(fixture.nativeElement.textContent).not.toContain('Offline');
        expect(buttonText(primaryButton())).toContain('Play');

        primaryButton().click();
        await fixture.whenStable();

        expect(playClicked).toHaveBeenCalledWith(STALKER_VOD);
        expect(playDownload).not.toHaveBeenCalled();
    });

    it('plays the provider source from the downloaded secondary action', async () => {
        completeDownload();
        await render();

        expect(providerPlayButton()?.getAttribute('aria-label')).toBe(
            'Play from this source'
        );
        providerPlayButton()?.click();
        await fixture.whenStable();

        expect(playClicked).toHaveBeenCalledWith(STALKER_VOD);
        expect(resumeClicked).not.toHaveBeenCalled();
        expect(playDownload).not.toHaveBeenCalled();
    });

    it('holds the downloaded provider action while a start is pending', async () => {
        completeDownload();
        await render();
        expect(providerPlayButton()?.disabled).toBe(false);

        // Same window as the primary action: a second start could not cancel
        // a launch already inside the player IPC.
        fixture.componentRef.setInput('playbackStartPending', true);
        fixture.detectChanges();
        expect(providerPlayButton()?.disabled).toBe(true);

        providerPlayButton()?.click();
        await fixture.whenStable();
        expect(playClicked).not.toHaveBeenCalled();
        expect(resumeClicked).not.toHaveBeenCalled();
    });

    it('resumes the provider source from the downloaded secondary action', async () => {
        completeDownload();
        await render({ playbackPosition: 83 });

        providerPlayButton()?.click();
        await fixture.whenStable();

        expect(resumeClicked).toHaveBeenCalledWith({
            item: STALKER_VOD,
            positionSeconds: 83,
        });
        expect(playClicked).not.toHaveBeenCalled();
        expect(playDownload).not.toHaveBeenCalled();
        // Start over lives in the "…" menu and stays there for a download.
        expect(await openStartOver()).not.toBeNull();
        await closeMenu();
    });

    it('has no MPV/VLC interface left: no session input, no external output, no external menu action', async () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: no host fed `externalPlayback` nor
        // listened to `externalPlayRequested` / `inlineExternalFallbackRequested`
        // once every page plays in the app.
        completeDownload();
        await render({ playbackPosition: 83 });
        const sheet = fixture.componentInstance;

        for (const name of [
            'externalPlayback',
            'externalPlayRequested',
            'inlineExternalFallbackRequested',
            'matchedExternalPlayback',
            'isExternalLaunchPending',
            'stopExternalPlayback',
        ]) {
            expect(name in sheet).toBe(false);
        }
        // The downloaded sheet's two plays both stay offered and enabled.
        expect(primaryButton().disabled).toBe(false);
        expect(providerPlayButton()?.disabled).toBe(false);

        sheet.runMenuAction('external-player');
        await fixture.whenStable();
        expect(playDownload).not.toHaveBeenCalled();
        expect(playClicked).not.toHaveBeenCalled();
        expect(resumeClicked).not.toHaveBeenCalled();
    });

    it('keeps normal provider Play as the undownloaded primary action', async () => {
        await render();

        expect(buttonText(primaryButton())).toContain('Play');
        expect(fixture.nativeElement.textContent).not.toContain('Offline');

        primaryButton().click();
        await fixture.whenStable();

        expect(playClicked).toHaveBeenCalledWith(STALKER_VOD);
        expect(resumeClicked).not.toHaveBeenCalled();
        expect(playDownload).not.toHaveBeenCalled();
    });

    it('keeps provider Play and hides offline actions in provider-only mode', async () => {
        completeDownload();
        await render({ providerOnly: true });

        expect(fixture.nativeElement.textContent).not.toContain('Offline');
        expect(fixture.nativeElement.textContent).not.toContain('Play Local');
        expect(providerPlayButton()).toBeNull();
        expect(byTestId('vod-download-start')).toBeNull();
        expect(buttonText(primaryButton())).toContain('Play');

        primaryButton().click();
        await fixture.whenStable();

        expect(playClicked).toHaveBeenCalledWith(STALKER_VOD);
        expect(playDownload).not.toHaveBeenCalled();
    });

    it('keeps provider Continue and Start over actions when undownloaded', async () => {
        await render({ playbackPosition: 83 });

        expect(buttonText(primaryButton())).toContain('Continue');
        expect(buttonText(primaryButton())).toContain('1:23');
        primaryButton().click();
        await fixture.whenStable();
        expect(resumeClicked).toHaveBeenCalledWith({
            item: STALKER_VOD,
            positionSeconds: 83,
        });

        const startOver = await openStartOver();
        expect(startOver).not.toBeNull();
        startOver?.click();
        await fixture.whenStable();
        expect(playClicked).toHaveBeenCalledWith(STALKER_VOD);
        expect(playDownload).not.toHaveBeenCalled();
    });

    describe('manual watched toggle', () => {
        const watchedButton = (): HTMLButtonElement =>
            byTestId('vod-watched-toggle') as HTMLButtonElement;
        const watchedLabel = (): string =>
            watchedButton().getAttribute('aria-label') ?? '';
        const watchedIcon = (): string | null =>
            watchedButton()
                .querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name') ?? null;

        it('offers Mark as Watched and emits the desired state', async () => {
            await render({ playbackPosition: 600 });
            const watchedToggled = jest.fn();
            fixture.componentInstance.watchedToggled.subscribe(watchedToggled);

            expect(watchedLabel()).toBe('Mark as Watched');
            expect(watchedButton().getAttribute('aria-pressed')).toBe('false');
            // The old sheet's « Marquer vu » draws a plain tick (`check`);
            // the ringed one is « Marquer non vu » (fiche-film.md:416).
            expect(watchedIcon()).toBe('check');
            expect(buttonText(primaryButton())).toContain('Continue');

            watchedButton().click();

            expect(watchedToggled).toHaveBeenCalledWith({
                item: STALKER_VOD,
                watched: true,
            });
        });

        it('shows Play instead of Resume once the movie is watched', async () => {
            await render({ playbackPosition: 5400, isWatched: true });
            const watchedToggled = jest.fn();
            fixture.componentInstance.watchedToggled.subscribe(watchedToggled);

            expect(buttonText(primaryButton())).toContain('Play');
            expect(buttonText(primaryButton())).not.toContain('Continue');
            expect(watchedLabel()).toBe('Mark as Unwatched');
            expect(watchedButton().getAttribute('aria-pressed')).toBe('true');
            expect(watchedButton().classList).toContain('is-active');
            expect(watchedIcon()).toBe('check_circle');

            watchedButton().click();

            expect(watchedToggled).toHaveBeenCalledWith({
                item: STALKER_VOD,
                watched: false,
            });
        });

        it.each([
            [
                'the inline player is mounted',
                () =>
                    fixture.componentRef.setInput('inlinePlayback', {
                        streamUrl: 'https://portal.example/movie.mp4',
                        title: 'Catalog Movie',
                    }),
            ],
            [
                'a watched write is in flight',
                () => fixture.componentRef.setInput('watchedToggleBusy', true),
            ],
            [
                'the stored position has not loaded yet',
                () =>
                    fixture.componentRef.setInput('watchedToggleReady', false),
            ],
            [
                'a playback start is still resolving',
                () =>
                    fixture.componentRef.setInput('playbackStartPending', true),
            ],
        ])('disables the toggle while %s', async (_label, arrange) => {
            await render();
            const watchedToggled = jest.fn();
            fixture.componentInstance.watchedToggled.subscribe(watchedToggled);
            arrange();
            fixture.detectChanges();

            expect(watchedButton().disabled).toBe(true);
            fixture.componentInstance.toggleWatched();
            expect(watchedToggled).not.toHaveBeenCalled();
        });
    });
});
