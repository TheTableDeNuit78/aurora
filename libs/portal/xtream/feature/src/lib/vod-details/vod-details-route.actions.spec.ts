import { Location } from '@angular/common';
import {
    Component,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
    afterEveryRender,
    Injector,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
} from '@iptvnator/portal/shared/util';
import { TitleListsService } from '@iptvnator/portal/shared/data-access/title-lists';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarService,
    type DownloadItem,
    DownloadsService,
    PlaybackPositionRuntimeBridgeService,
    SettingsStore,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import {
    PlaybackPositionData,
    XtreamCategory,
    XtreamVodDetails,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import {
    CastCrewRowComponent,
    TrailerDialogService,
    VOD_SOURCE_AHEAD,
} from '@iptvnator/ui/components';
import { PortalInlinePlayerComponent } from '@iptvnator/ui/playback';
import { BehaviorSubject, NEVER, of } from 'rxjs';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import { provideAccountFullHeld } from '../account-full/testing/account-full-check.testing';
import { provideFilmNotAsked } from './vod-details-route.harness';
import { provideSheetCountriesNotRead } from '../xtream-sheet-countries.testing';

// The actor's page, loaded with the person asked ahead.
jest.mock('../actor/xtream-actor-route.component', () => ({}));

@Component({
    selector: 'app-portal-inline-player',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '<div data-testid="inline-vod-player"></div>',
})
class StubPortalInlinePlayerComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly playback = input<unknown>(null);
    // What « Tu regardes » recalls (window 4's idea 24, c938a8c80).
    readonly overview = input<string | null>(null);
    readonly year = input<string | null>(null);
    // Multi-source wiring: the real player takes these, so the stub has to
    // accept them or the template binding fails to compile.
    readonly alternativeSources = input<unknown>([]);
    readonly providerSilent = input(false);
    readonly anotherVersion = input<(() => boolean) | null>(null);
    readonly allSources = input<unknown>([]);
    readonly sourcesAutoFailoverEnabled = input(false);
    readonly sourcesPlaybackLive = input(false);
    readonly sourcesAutoFailoverToggled = output<boolean>();
    readonly alternativeSourceRequested = output<string>();
    readonly sourcePinRequested = output<string>();
    readonly sourceCheckRequested = output<string>();
    readonly playbackFailed = output<unknown>();
    readonly filmCut = output<void>();
    readonly hearTime = input<
        ((event: { currentTime: number; duration: number }) => void) | null
    >(null);
    readonly closed = output<void>();
    readonly backClicked = output<void>();
    readonly streamUrlCopied = output<void>();
    // « Sur la télé » in the player (Hugo, 1 Dec. 2026 at 14:09).
    readonly castAvailable = input(false);
    readonly castBusy = input(false);
    readonly castRequested = output<void>();
}
type SparseVodItem = XtreamVodDetails & {
    readonly container_extension: string;
    readonly name: string;
    readonly stream_icon: string;
    readonly stream_id: number;
};
/**
 * 3R-JEST-WEB-ESM-VOD-ACTIONS: a press reaches the player through native
 * awaits (the pinned source is asked first), and « Vu » waits for the film's
 * position to be read. The app runs without zone.js, so nothing drains them
 * at the end of the click: the test waits for a macrotask, which runs once
 * every already-resolved await has.
 */
const settle = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 0));
describe('VodDetailsRouteComponent fallback actions', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    const selectedItem = signal<XtreamVodDetails | null>(null);
    const downloadsAvailable = signal(false);
    const isFavorite = signal(false);
    const downloads = signal<DownloadItem[]>([]);
    const activeSession = signal<unknown>(null);
    const currentPlaylist = signal({
        id: 'playlist-1',
        userAgent: 'IPTVnator',
        referrer: 'https://referrer.example',
        origin: 'https://origin.example',
    });
    const vodStreams = signal<Partial<XtreamVodStream>[]>([]);
    const vodCategories = signal<Partial<XtreamCategory>[]>([]);
    const vodStreamsPlaylistId = signal<string | null>('playlist-1');
    const vodCategoriesPlaylistId = signal<string | null>('playlist-1');
    const routeParams = new BehaviorSubject({
        vodId: '650020',
        categoryId: '235',
    });
    const constructVodStreamUrl = jest
        .fn()
        .mockReturnValue('http://example.com/movie/650020.mp4');
    const startDownload = jest.fn().mockResolvedValue(undefined);
    const isDownloaded = jest.fn().mockReturnValue(false);
    const getDownloadedFilePath = jest.fn();
    const playDownload = jest.fn().mockResolvedValue(undefined);
    const revealFile = jest.fn().mockResolvedValue({ success: true });
    const toggleFavorite = jest.fn();
    const savePlaybackPositionOrThrow = jest.fn().mockResolvedValue(undefined);
    const loadAllPositions = jest.fn().mockResolvedValue(undefined);
    const sparseItem = (): SparseVodItem => ({
        info: [],
        stream_id: 650020,
        container_extension: 'mp4',
        name: 'Catalog movie',
        stream_icon: 'https://example.com/catalog-poster.jpg',
    });
    const richItem = (): XtreamVodDetails =>
        ({
            info: {
                name: 'Metadata movie',
                description: 'A populated description',
                movie_image: 'https://example.com/metadata-poster.jpg',
                releasedate: '2025-01-02',
            },
            movie_data: {
                stream_id: 650020,
                name: 'Metadata movie',
                container_extension: 'mp4',
            },
        }) as XtreamVodDetails;
    const unplayableRichItem = (): XtreamVodDetails =>
        ({
            ...richItem(),
            movie_data: {
                stream_id: 650020,
                name: 'Metadata movie',
                container_extension: '',
            },
        }) as XtreamVodDetails;
    beforeEach(async () => {
        window.history.replaceState({}, '', window.location.href);
        routeParams.next({ vodId: '650020', categoryId: '235' });
        selectedItem.set(null);
        downloads.set([]);
        downloadsAvailable.set(false);
        activeSession.set(null);
        isFavorite.set(false);
        currentPlaylist.set({
            id: 'playlist-1',
            userAgent: 'IPTVnator',
            referrer: 'https://referrer.example',
            origin: 'https://origin.example',
        });
        vodStreams.set([]);
        vodCategories.set([]);
        vodStreamsPlaylistId.set('playlist-1');
        vodCategoriesPlaylistId.set('playlist-1');
        constructVodStreamUrl.mockClear();
        startDownload.mockClear();
        isDownloaded
            .mockReset()
            .mockImplementation(
                (
                    xtreamId: number,
                    playlistId: string,
                    contentType: 'vod' | 'episode'
                ) => {
                    const item = downloads().find(
                        (download) =>
                            download.xtreamId === xtreamId &&
                            download.playlistId === playlistId &&
                            download.contentType === contentType
                    );
                    return (
                        item?.status === 'completed' &&
                        !!item.filePath &&
                        item.fileAvailability !== 'missing'
                    );
                }
            );
        getDownloadedFilePath
            .mockReset()
            .mockImplementation(
                (
                    xtreamId: number,
                    playlistId: string,
                    contentType: 'vod' | 'episode'
                ) => {
                    const item = downloads().find(
                        (download) =>
                            download.xtreamId === xtreamId &&
                            download.playlistId === playlistId &&
                            download.contentType === contentType
                    );
                    return item?.status === 'completed' &&
                        item.fileAvailability !== 'missing'
                        ? item.filePath
                        : undefined;
                }
            );
        playDownload.mockClear();
        revealFile.mockClear();
        toggleFavorite.mockClear();
        savePlaybackPositionOrThrow.mockClear().mockResolvedValue(undefined);
        loadAllPositions.mockClear();
        await TestBed.configureTestingModule({
            imports: [VodDetailsRouteComponent],
            providers: [
                provideAccountFullHeld(),
                provideFilmNotAsked(),
                provideSheetCountriesNotRead(),
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: routeParams,
                        snapshot: {
                            params: {
                                vodId: '650020',
                                categoryId: '235',
                            },
                        },
                    },
                },
                {
                    provide: Router,
                    useValue: { navigate: jest.fn() },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        selectedItem,
                        isLoadingDetails: signal(false),
                        detailsError: signal(null),
                        detailsErrorStatus: signal(null),
                        detailsErrorCode: signal(null),
                        isFavorite,
                        currentPlaylist,
                        vodStreams,
                        vodCategories,
                        vodStreamsPlaylistId,
                        vodCategoriesPlaylistId,
                        selectionResets: signal(0),
                        fetchVodDetailsWithMetadata: jest.fn(),
                        cancelDetailsRequest: jest.fn(),
                        checkFavoriteStatus: jest.fn(),
                        setSelectedItem: jest.fn(),
                        toggleFavorite,
                        constructVodStreamUrl,
                        addRecentItem: jest.fn(),
                        backfillContentMetadata: jest.fn(),
                        loadAllPositions,
                        showFilmPosition: jest.fn(),
                        // The catalog's positions (C145 d5), empty here.
                        positionsPlaylistId: signal(null),
                        positionsLoadState: signal('idle'),
                        playbackPositions: signal(new Map()),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: downloadsAvailable,
                        downloads,
                        isDownloaded,
                        isDownloading: jest.fn().mockReturnValue(false),
                        isPaused: jest.fn().mockReturnValue(false),
                        resumeDownloadByContent: jest.fn(),
                        startDownload,
                        getDownloadedFilePath,
                        getDownloadByContent: jest.fn(),
                        getProgressPercent: jest.fn().mockReturnValue(0),
                        cancelDownload: jest.fn().mockResolvedValue({
                            success: true,
                        }),
                        revealFile,
                        playDownload,
                        // Idea 130: a format the app does not read.
                        openDownloadHere: async () => ({ success: false }),
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession,
                        closeSession: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getPlaybackPosition: jest.fn().mockResolvedValue(null),
                        savePlaybackPosition: jest.fn(),
                        savePlaybackPositionOrThrow,
                        clearPlaybackPositionOrThrow: jest
                            .fn()
                            .mockResolvedValue(undefined),
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: jest.fn(),
                    },
                },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: false,
                        buildLink: jest.fn(),
                        matchRecommendations: jest.fn(),
                        visible: <T>(items: T[]) => items,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        language: signal('en'),
                        ageRatingCountry: signal('auto'),
                    },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: Location, useValue: { back: jest.fn() } },
            ],
        })
            .overrideComponent(VodDetailsRouteComponent, {
                remove: { imports: [PortalInlinePlayerComponent] },
                add: { imports: [StubPortalInlinePlayerComponent] },
            })
            .compileComponents();
        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    });

    afterEach(() => {
        window.history.replaceState({}, '', window.location.href);
        fixture?.destroy();
        localStorage.clear();
    });
    it('ignores catalog data owned by another playlist', () => {
        currentPlaylist.set({
            id: 'playlist-b',
            userAgent: 'IPTVnator',
            referrer: 'https://referrer.example',
            origin: 'https://origin.example',
        });
        vodStreamsPlaylistId.set('playlist-a');
        vodCategoriesPlaylistId.set('playlist-a');
        vodStreams.set([
            {
                name: 'Stale catalog title',
                stream_id: 650020,
                container_extension: 'mkv',
            },
        ]);
        vodCategories.set([
            {
                category_id: '235',
                category_name: 'Stale category',
            },
        ]);

        fixture.detectChanges();

        expect(fixture.componentInstance.selectedCatalogItem()).toBeNull();
        expect(fixture.componentInstance.selectedCategory()).toBeNull();
    });
    it('marks the movie watched from the action row and refreshes catalog badges', async () => {
        selectedItem.set(richItem());
        fixture.detectChanges();
        await settle();
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const toggle = host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-watched-toggle"]'
        );
        expect(toggle).not.toBeNull();
        expect(toggle?.getAttribute('aria-pressed')).toBe('false');

        toggle?.click();
        await fixture.whenStable();
        await settle();
        fixture.detectChanges();

        expect(savePlaybackPositionOrThrow).toHaveBeenCalledWith(
            'playlist-1',
            expect.objectContaining({
                contentXtreamId: 650020,
                contentType: 'vod',
            })
        );
        expect(loadAllPositions).toHaveBeenCalledWith('playlist-1');
        expect(
            host
                .querySelector('[data-testid="vod-watched-toggle"]')
                ?.getAttribute('aria-pressed')
        ).toBe('true');
        // A watched copy reads Play, never "Resume" from its final seconds.
        expect(host.querySelector('.play-btn--resume')).toBeNull();
    });
    it('starts playable sparse VOD inline with catalog presentation', async () => {
        const item = sparseItem();
        selectedItem.set(item);
        downloadsAvailable.set(true);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('button.play-btn')).not.toBeNull();
        expect(
            host.querySelector('[data-testid="vod-favorite-toggle"]')
        ).not.toBeNull();
        expect(
            host.querySelector('[data-testid="vod-download-start"]')
        ).not.toBeNull();
        host.querySelector<HTMLButtonElement>('button.play-btn')?.click();
        await settle();
        fixture.detectChanges();
        expect(constructVodStreamUrl).toHaveBeenCalledWith(item);
        const inlinePlayer = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        expect(inlinePlayer.playback()).toEqual(
            expect.objectContaining({
                streamUrl: 'http://example.com/movie/650020.mp4',
                title: 'Catalog movie',
                thumbnail: 'https://example.com/catalog-poster.jpg',
            })
        );
        const expectedKey = createPlaybackSessionKey({
            kind: 'vod',
            sourceId: 'playlist-1',
            contentId: 650020,
        });
        expect(inlinePlayer.playbackSessionKey()).toBe(expectedKey);

        fixture.componentInstance.inlinePlayback.set({
            streamUrl: 'https://copy.example/movie/9001.mkv',
            title: 'Catalog movie',
            headers: { 'User-Agent': 'Copy Provider' },
            contentInfo: {
                playlistId: 'copy-playlist',
                contentXtreamId: 9001,
                contentType: 'vod',
            },
        });
        fixture.detectChanges();
        expect(inlinePlayer.playbackSessionKey()).toBe(expectedKey);
        expect(
            host.querySelector('app-portal-detail-shell')?.classList
        ).toContain('shell-host--watch');

        // 5-FILM-TEMPS-REVERIFIE-LA-FICHE-F1: the sheet hears each second of
        // its film, and is not checked for it.
        const hears = jest.spyOn(
            fixture.componentInstance['msUi'],
            'handleInlineTimeUpdate'
        );
        const plays = async (currentTime: number) => {
            inlinePlayer.hearTime()?.({ currentTime, duration: 5_400 });
            await new Promise((resolve) => setTimeout(resolve, 30));
        };
        await plays(8);
        let checks = 0;
        afterEveryRender(() => checks++, {
            injector: TestBed.inject(Injector),
        });
        // The counter asks for a first check itself.
        await plays(9);
        checks = 0;
        await plays(10);
        expect(hears).toHaveBeenCalledTimes(3);
        expect(checks).toBe(0);
    });
    // 5-BANDE-ANNONCE-DES-LE-SURVOL-F3 (24 Dec 2026).
    it('makes the trailer ready once the pointer rests on its button', async () => {
        const item = richItem();
        selectedItem.set({
            ...item,
            info: {
                ...item.info,
                name: 'Le Prénom',
                youtube_trailer: 'dQw4w9WgXcQ',
            },
        } as unknown as XtreamVodDetails);
        fixture.detectChanges();
        const prepare = jest
            .spyOn(TestBed.inject(TrailerDialogService), 'prepare')
            .mockImplementation();
        const button = (fixture.nativeElement as HTMLElement)
            .querySelector('[data-testid="vod-trailer"]')
            ?.closest('app-detail-action-button') as HTMLElement;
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
        });
    });
    // The old sheet's row (fiche-film.md « La rangée des boutons »): Lire ·
    // Télécharger · ☆ · ⋯ — IPTVnator's « watched » toggle kept before ⋯.
    // « Télécharger » is a text button; the favourite is the old star, his
    // lists right after it (idea 122). 3.57: « Bande-annonce » after Play,
    // whether the film has one or not.
    it('orders the row as the old sheet: Play, trailer, Download, star, lists, watched, more', () => {
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const order = Array.from(
            host.querySelectorAll<HTMLElement>('.action-buttons [data-testid]')
        ).map((element) => element.dataset['testid']);
        expect(order).toEqual([
            'vod-primary-action',
            'vod-trailer',
            'vod-download-start',
            'vod-favorite-toggle',
            'vod-lists',
            'vod-watched-toggle',
            'vod-more-menu',
        ]);
        const download = host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-download-start"]'
        );
        expect(download?.classList).toContain('play-btn--secondary');
        const label = () =>
            host
                .querySelector(
                    '[data-testid="vod-download-start"] .play-btn__label'
                )
                ?.textContent?.trim();
        expect(label()).toBe('DOWNLOADS.DOWNLOAD');
        // Idea 133: its size too, when the provider scanned the file.
        selectedItem.set({
            ...sparseItem(),
            info: { bitrate: 6251, duration: '02:09:04' },
        } as unknown as XtreamVodDetails);
        fixture.detectChanges();
        expect(label()).toBe('DOWNLOADS.DOWNLOAD_ABOUT');
        expect(
            host
                .querySelector('[data-testid="vod-favorite-toggle"] mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('star_border');
        // Not watched yet: the old sheet's plain tick (`check`, lucide
        // Check), not the ringed one it shows once watched
        // (notes/ecrans-ancien/fiche-film.md:416; seen in the exe, 20 Nov
        // 2026: both were the ringed tick).
        expect(
            host
                .querySelector('[data-testid="vod-watched-toggle"] mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('check');

        isFavorite.set(true);
        fixture.detectChanges();
        expect(
            host
                .querySelector('[data-testid="vod-favorite-toggle"] mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('star');
    });

    // Idea 122 (Hugo, 22 Dec 2026): « un bouton marque-page sur l'affiche et
    // la fiche ». Kept by the name and the poster of its card in Films.
    it.each([
        [
            'its card in Films',
            [{ stream_id: 650020, name: 'Card', stream_icon: 'card.jpg' }],
            { name: 'Card', poster: 'card.jpg' },
        ],
        [
            'the sheet, its list not loaded',
            [],
            {
                name: 'Catalog movie',
                poster: 'https://example.com/catalog-poster.jpg',
            },
        ],
    ])(
        'puts the film in « À voir plus tard » at the click of « Liste », named by %s',
        (_from, rows, kept) => {
            vodStreams.set(rows);
            selectedItem.set(sparseItem());
            fixture.detectChanges();
            const button = () =>
                (
                    fixture.nativeElement as HTMLElement
                ).querySelector<HTMLButtonElement>('[data-testid="vod-lists"]');
            const icon = () =>
                button()
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name');
            expect(button()?.getAttribute('aria-pressed')).toBe('false');
            expect(icon()).toBe('bookmark_border');

            button()?.click();
            fixture.detectChanges();

            expect(button()?.getAttribute('aria-pressed')).toBe('true');
            expect(icon()).toBe('bookmark');
            expect(TestBed.inject(TitleListsService).lists()).toEqual([
                expect.objectContaining({
                    id: 'later',
                    titles: [
                        {
                            account: 'playlist-1',
                            type: 'movie',
                            id: '650020',
                            at: expect.any(Number),
                            ...kept,
                        },
                    ],
                }),
            ]);
            // His favourites are another thing.
            expect(toggleFavorite).not.toHaveBeenCalled();
        }
    );

    it('puts « Titres similaires » right under the head, before cast and crew, as on the old sheet', () => {
        selectedItem.set(richItem());
        fixture.detectChanges();
        const extras = (fixture.nativeElement as HTMLElement).querySelector(
            '[detail-extras]'
        );
        expect(
            Array.from(extras?.children ?? []).map((child) =>
                child.tagName.toLowerCase()
            )
        ).toEqual(['app-similar-rail', 'app-cast-crew-row']);
    });

    it('asks TMDB for a cast member told before the click', () => {
        selectedItem.set(richItem());
        fixture.detectChanges();
        const askPersonAhead = jest
            .spyOn(TestBed.inject(TmdbEnrichmentService), 'askPersonAhead')
            .mockReturnValue(undefined);

        fixture.debugElement
            .query(By.directive(CastCrewRowComponent))
            .componentInstance.personPrefetch.emit({
                name: 'Mara',
                tmdbPersonId: 77,
            });
        expect(askPersonAhead.mock.calls).toEqual([[77]]);
    });

    // 5-FICHES-AUTRE-VERSION-AVANT-LE-CLIC-F4: the rows of the versions, and
    // the button that would start a pinned one.
    it.each([
        ['vod-primary-action', false],
        ['vod-play-provider', true],
    ])(
        'asks the version « %s » would start before its click (downloaded: %s)',
        (testId, downloaded) => {
            selectedItem.set(sparseItem());
            downloadsAvailable.set(true);
            isDownloaded.mockReturnValue(downloaded);
            const { multiSource } = fixture.componentInstance;
            const ask = jest
                .spyOn(multiSource, 'askPinnedAhead')
                .mockReturnValue(undefined);
            fixture.detectChanges();
            expect(fixture.debugElement.injector.get(VOD_SOURCE_AHEAD)).toBe(
                multiSource
            );

            const press = (id: string) =>
                (fixture.nativeElement as HTMLElement)
                    .querySelector(`[data-testid="${id}"]`)
                    ?.dispatchEvent(
                        Object.assign(
                            new Event('pointerdown', { bubbles: true }),
                            { button: 0, isPrimary: true }
                        )
                    );
            // A downloaded film plays its file: its main button asks nothing.
            if (downloaded) press('vod-primary-action');
            expect(ask).not.toHaveBeenCalled();
            press(testId);
            expect(ask).toHaveBeenCalledTimes(1);
        }
    );

    // Window 4's « Tu regardes » (idea 24, c938a8c80): the inline player
    // gets the summary and the year the sheet reads, for its pause screen.
    it('hands the inline player the summary and the year of the film', async () => {
        selectedItem.set(richItem());
        fixture.detectChanges();
        (fixture.nativeElement as HTMLElement)
            .querySelector<HTMLButtonElement>('button.play-btn')
            ?.click();
        await settle();
        fixture.detectChanges();
        const inlinePlayer = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        expect(inlinePlayer.overview()).toBe('A populated description');
        expect(inlinePlayer.year()).toBe('2025');

        // BASCULE-AUTO-6: a cut told by the player asks for the next copy.
        const ask = jest.spyOn(
            fixture.componentInstance.multiSource,
            'askNextAhead'
        );
        inlinePlayer.filmCut.emit();
        expect(ask).toHaveBeenCalledTimes(1);
    });

    it('binds the detail heart to the displayed metadata identity', async () => {
        const item = richItem();
        if (item.info && !Array.isArray(item.info)) item.info.tmdb_id = 200;
        // DEFAUT-ETOILE-ANNEE: the list's name, never the detail's own.
        const listTitle = 'FR - Metadata movie (2025)';
        if (item.movie_data) item.movie_data.name = listTitle;
        selectedItem.set(item);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.nativeElement
            .querySelector('[data-testid="vod-favorite-toggle"]')
            .click();
        await fixture.whenStable();
        expect(toggleFavorite).toHaveBeenCalledWith(
            '650020',
            'playlist-1',
            'movie',
            undefined,
            { tmdbId: 200, releaseYear: 2025, listTitle }
        );
        const store = TestBed.inject(XtreamStore) as unknown as {
            checkFavoriteStatus: jest.Mock;
        };
        expect(store.checkFavoriteStatus).toHaveBeenLastCalledWith(
            650020,
            'playlist-1',
            'movie',
            { tmdbId: 200, releaseYear: 2025, listTitle }
        );
    });

    // H26 4-R10 (window 1, 27 Nov 2026 at 12:10): Favoris › a film, its star
    // taken off in its sheet, « Retour »: the list, alive under the sheet,
    // still showed it. The sheet tells it now, as the grid's star does — when
    // it closes, so the list reloading under it never closes it.
    it('H26 4-R10: a star taken off in the sheet tells the Favoris page under it when the sheet closes', async () => {
        const heard = jest.fn();
        window.addEventListener('iptvnator-favorites-changed', heard);
        try {
            selectedItem.set(richItem());
            isFavorite.set(true);
            fixture.detectChanges();
            await fixture.whenStable();
            toggleFavorite.mockResolvedValueOnce(false);
            fixture.nativeElement
                .querySelector('[data-testid="vod-favorite-toggle"]')
                .click();
            await fixture.whenStable();
            expect(heard).not.toHaveBeenCalled();

            fixture.destroy();
            await new Promise((done) => setTimeout(done, 0));
            expect(heard).toHaveBeenCalledTimes(1);
        } finally {
            window.removeEventListener('iptvnator-favorites-changed', heard);
        }
    });

    it('reuses the sparse item for resume, favorite, and download', async () => {
        const item = sparseItem();
        selectedItem.set(item);
        downloadsAvailable.set(true);
        fixture.detectChanges();
        await fixture.whenStable();
        const storedPosition = {
            contentXtreamId: 650020,
            contentType: 'vod',
            playlistId: 'playlist-1',
            positionSeconds: 42,
            durationSeconds: 120,
        } satisfies PlaybackPositionData;
        // Both, as `loadPosition` does: the Resume button reads the ROUTE
        // copy's row, while `vodPlaybackPosition` follows whichever copy last
        // reported — multi-source can put those on different streams.
        fixture.componentInstance.vodPlaybackPosition.set(storedPosition);
        fixture.componentInstance['playback'].routePlaybackPosition.set(
            storedPosition
        );
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-primary-action"]'
        )?.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-favorite-toggle"]'
        )?.click();
        host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-download-start"]'
        )?.click();
        await fixture.whenStable();

        expect(constructVodStreamUrl).toHaveBeenNthCalledWith(1, item);
        expect(constructVodStreamUrl).toHaveBeenNthCalledWith(2, item);
        expect(toggleFavorite).toHaveBeenCalledWith(
            '650020',
            'playlist-1',
            'movie',
            undefined,
            undefined
        );
        expect(startDownload).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: {
                    origin: 'https://origin.example',
                    referer: 'https://referrer.example',
                    userAgent: 'IPTVnator',
                },
                title: 'Catalog movie',
                posterUrl: 'https://example.com/catalog-poster.jpg',
                url: 'http://example.com/movie/650020.mp4',
            })
        );
        const inlinePlayer = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        expect(inlinePlayer.playback()).toEqual(
            expect.objectContaining({ startTime: 42 })
        );
    });

    it('passes a resolved direct address to the app player and downloads', async () => {
        const url = 'https://media.example/film?token=demo';
        const item = {
            ...richItem(),
            movie_data: {
                ...richItem().movie_data,
                container_extension: null,
                direct_source: url,
            },
        } as unknown as XtreamVodDetails;
        selectedItem.set(item);
        downloadsAvailable.set(true);
        fixture.detectChanges();
        constructVodStreamUrl.mockReturnValueOnce(url);
        await fixture.componentInstance.playVod(item);
        expect(fixture.componentInstance.inlinePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: url,
                contentInfo: {
                    playlistId: 'playlist-1',
                    contentXtreamId: 650020,
                    contentType: 'vod',
                },
            })
        );
        constructVodStreamUrl.mockReturnValueOnce(url);
        await fixture.componentInstance.downloadVod(item);
        expect(startDownload).toHaveBeenCalledWith(
            expect.objectContaining({
                url,
                xtreamId: 650020,
                playlistId: 'playlist-1',
            })
        );
    });

    it('cannot launch or download when URL construction rejects stored credentials', async () => {
        const item = richItem();
        selectedItem.set(item);
        downloadsAvailable.set(true);
        fixture.detectChanges();
        constructVodStreamUrl.mockReturnValueOnce('');
        await fixture.componentInstance.playVod(item);
        constructVodStreamUrl.mockReturnValueOnce('');
        await fixture.componentInstance.downloadVod(item);
        expect(startDownload).not.toHaveBeenCalled();
        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
    });

    it('renders Offline and offline-first actions for sparse downloaded details', async () => {
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        getDownloadedFilePath.mockReturnValue('/downloads/catalog-movie.mp4');

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const primary =
            host.querySelector<HTMLButtonElement>('button.play-btn');
        expect(host.textContent).toContain('DOWNLOADS.OFFLINE');
        expect(primary?.textContent).toContain('DOWNLOADS.PLAY_LOCAL');
        // The download slot flips to the done state: a checkmark whose click
        // reveals the finished file, replacing the old labeled secondary.
        expect(
            host.querySelector('[data-testid="vod-download-done"]')
        ).not.toBeNull();
        expect(
            host.querySelector('[data-testid="vod-download-start"]')
        ).toBeNull();
        // On a phone, no pointer says what a round does: its word is there.
        const words = ['vod-download-done', 'vod-play-provider'].map((id) =>
            host
                .querySelector(`[data-testid="${id}"] .icon-btn__word`)
                ?.textContent?.trim()
        );
        expect(words).toEqual([
            'EMBEDDED_MPV.PLAYER.DOWNLOAD_DONE',
            'PORTALS.MULTI_SOURCE.PLAY_FROM_SOURCE',
        ]);

        primary?.click();
        await fixture.whenStable();

        expect(playDownload).toHaveBeenCalledWith(
            '/downloads/catalog-movie.mp4'
        );
        expect(constructVodStreamUrl).not.toHaveBeenCalled();
    });

    it('keeps a missing completed file on provider playback', async () => {
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        downloads.set([
            {
                contentType: 'vod',
                fileAvailability: 'missing',
                filePath: '/downloads/catalog-movie.mp4',
                id: 42,
                playlistId: 'playlist-1',
                status: 'completed',
                title: 'Catalog movie',
                url: 'https://example.test/catalog-movie.mp4',
                xtreamId: 650020,
            },
        ]);

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const primary =
            host.querySelector<HTMLButtonElement>('button.play-btn');
        expect(host.textContent).not.toContain('DOWNLOADS.OFFLINE');
        expect(primary?.textContent).toContain('XTREAM.PLAY');

        primary?.click();
        await fixture.whenStable();

        expect(playDownload).not.toHaveBeenCalled();
        expect(constructVodStreamUrl).toHaveBeenCalled();
    });

    it('renders Offline in rich downloaded details', () => {
        selectedItem.set(richItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(
            host.querySelector('[data-testid="xtream-vod-fallback"]')
        ).toBeNull();
        expect(host.textContent).toContain('DOWNLOADS.OFFLINE');
        expect(
            host.querySelector<HTMLButtonElement>('button.play-btn')
                ?.textContent
        ).toContain('DOWNLOADS.PLAY_LOCAL');
    });

    it('keeps provider playback and hides offline actions in provider-only mode', async () => {
        window.history.replaceState(
            { detailPresentation: 'provider-only' },
            '',
            window.location.href
        );
        selectedItem.set(richItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        getDownloadedFilePath.mockReturnValue('/downloads/metadata-movie.mp4');

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const primary =
            host.querySelector<HTMLButtonElement>('button.play-btn');
        expect(fixture.componentInstance.providerOnly()).toBe(true);
        expect(host.textContent).not.toContain('DOWNLOADS.OFFLINE');
        expect(host.textContent).not.toContain('DOWNLOADS.PLAY_LOCAL');
        expect(host.textContent).not.toContain(
            'PORTALS.MULTI_SOURCE.PLAY_FROM_SOURCE'
        );
        expect(primary?.textContent).toContain('XTREAM.PLAY');

        primary?.click();
        await fixture.whenStable();

        expect(constructVodStreamUrl).toHaveBeenCalled();
        expect(playDownload).not.toHaveBeenCalled();
    });

    it('does not leak provider-only mode when the route host is reused', () => {
        window.history.replaceState(
            { detailPresentation: 'provider-only' },
            '',
            window.location.href
        );
        selectedItem.set(richItem());
        fixture.detectChanges();
        expect(fixture.componentInstance.providerOnly()).toBe(true);
        const firstSessionKey = fixture.componentInstance.playbackSessionKey();

        window.history.replaceState({}, '', window.location.href);
        selectedItem.set({
            ...richItem(),
            movie_data: {
                ...richItem().movie_data,
                stream_id: 650021,
            },
        } as XtreamVodDetails);
        routeParams.next({ vodId: '650021', categoryId: '236' });
        fixture.detectChanges();

        expect(fixture.componentInstance.providerOnly()).toBe(false);
        expect(fixture.componentInstance.playbackSessionKey()).not.toBe(
            firstSessionKey
        );
        expect(fixture.componentInstance.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'vod',
                sourceId: 'playlist-1',
                contentId: 650021,
            })
        );
    });

    it.each([null, undefined, '', '   '])(
        'keeps collection actions without a playback extension %p',
        async (extension) => {
            selectedItem.set({
                ...richItem(),
                movie_data: {
                    ...richItem().movie_data,
                    container_extension: extension,
                },
            } as XtreamVodDetails);
            fixture.detectChanges();
            await fixture.whenStable();
            fixture.detectChanges();
            const host = fixture.nativeElement as HTMLElement;
            const primary =
                host.querySelector<HTMLButtonElement>('button.play-btn');
            expect(primary).not.toBeNull();
            expect(primary?.disabled).toBe(true);
            expect(host.textContent).toContain(
                'XTREAM.DETAIL_FALLBACK.PLAYBACK_UNAVAILABLE'
            );
            host.querySelector<HTMLButtonElement>(
                '[data-testid="vod-favorite-toggle"]'
            )?.click();
            expect(toggleFavorite).toHaveBeenCalledWith(
                '650020',
                'playlist-1',
                'movie',
                undefined,
                expect.anything()
            );
            const watched = host.querySelector<HTMLButtonElement>(
                '[data-testid="vod-watched-toggle"]'
            );
            expect(watched).not.toBeNull();
            expect(watched?.disabled).toBe(false);
            watched?.click();
            await fixture.whenStable();
            expect(savePlaybackPositionOrThrow).toHaveBeenCalled();
            expect(constructVodStreamUrl).not.toHaveBeenCalled();
            expect(startDownload).not.toHaveBeenCalled();
        }
    );

    it('plays a rich downloaded movie locally without a usable provider source', async () => {
        selectedItem.set(unplayableRichItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        getDownloadedFilePath.mockReturnValue('/downloads/metadata-movie.mp4');

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const primary =
            host.querySelector<HTMLButtonElement>('button.play-btn');
        expect(fixture.componentInstance.playableVodItem()).toBeNull();
        expect(host.textContent).toContain('DOWNLOADS.OFFLINE');
        expect(primary?.textContent).toContain('DOWNLOADS.PLAY_LOCAL');
        expect(host.textContent).not.toContain(
            'PORTALS.MULTI_SOURCE.PLAY_FROM_SOURCE'
        );

        primary?.click();
        await fixture.whenStable();

        expect(playDownload).toHaveBeenCalledWith(
            '/downloads/metadata-movie.mp4'
        );
        expect(constructVodStreamUrl).not.toHaveBeenCalled();
    });

    it('still offers provider playback for a downloaded movie with no alternatives', async () => {
        // The primary button plays the local file once downloaded, and the
        // sources chip only appears when another playlist carries the film —
        // so without this control a single-playlist library loses every way
        // to stream the provider's copy.
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        const playPinned = jest
            .spyOn(fixture.componentInstance.multiSource, 'playPinnedSource')
            .mockResolvedValue('played');

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(fixture.componentInstance.multiSource.hasAlternatives()).toBe(
            false
        );
        const providerButton = host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-play-provider"]'
        );
        expect(providerButton).not.toBeNull();

        providerButton?.click();
        await fixture.whenStable();

        expect(playPinned).toHaveBeenCalled();
        expect(playDownload).not.toHaveBeenCalled();
    });

    it('reveals the finished file from the downloaded state button', async () => {
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        getDownloadedFilePath.mockReturnValue('/downloads/catalog-movie.mp4');

        fixture.detectChanges();

        (fixture.nativeElement as HTMLElement)
            .querySelector<HTMLButtonElement>(
                '[data-testid="vod-download-done"]'
            )
            ?.click();
        await fixture.whenStable();

        expect(revealFile).toHaveBeenCalledWith('/downloads/catalog-movie.mp4');
        expect(playDownload).not.toHaveBeenCalled();
        expect(constructVodStreamUrl).not.toHaveBeenCalled();

        // The phone has no folder: the films it keeps, instead (6.3).
        revealFile.mockClear();
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        try {
            (fixture.nativeElement as HTMLElement)
                .querySelector<HTMLButtonElement>(
                    '[data-testid="vod-download-done"]'
                )
                ?.click();
            await fixture.whenStable();
            expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(
                ['/workspace', 'downloads'],
                { queryParams: { view: 'disk' } }
            );
            expect(revealFile).not.toHaveBeenCalled();
        } finally {
            delete app.AuroraPhone;
        }
    });

    // An MPV session of this film (one left running before the update) no
    // longer holds the sheet: nothing on it can stop or follow it any more,
    // so « Lire en local » and « Lire depuis la source » stay offered.
    it('keeps local and provider playback offered beside an MPV session of the film', async () => {
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        activeSession.set({
            player: 'mpv',
            status: 'launching',
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 650020,
                contentType: 'vod',
            },
        });
        const position = {
            contentXtreamId: 650020,
            contentType: 'vod',
            playlistId: 'playlist-1',
            positionSeconds: 42,
            durationSeconds: 120,
        } satisfies PlaybackPositionData;

        fixture.detectChanges();
        fixture.componentInstance.vodPlaybackPosition.set(position);
        fixture.componentInstance['playback'].routePlaybackPosition.set(
            position
        );
        fixture.detectChanges();
        await fixture.whenStable();

        const host = fixture.nativeElement as HTMLElement;
        const primary = host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-primary-action"]'
        );
        expect(primary?.disabled).toBe(false);
        expect(primary?.textContent).toContain('DOWNLOADS.PLAY_LOCAL');
        const provider = host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-play-provider"]'
        );
        expect(provider).not.toBeNull();
        expect(provider?.disabled).toBe(false);
    });
});
