import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import { Location } from '@angular/common';
import {
    ContentHeroComponent,
    VodMoreMenuComponent,
} from '@iptvnator/ui/components';
import {
    OpenedSheetsService,
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    VideoPlayer,
    XtreamCategory,
    XtreamVodDetails,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import { DownloadsService, SettingsStore } from '@iptvnator/services';
import {
    PcDownloadsService,
    PcFilmsService,
} from '@iptvnator/services/pc-films';
import { MatSnackBar } from '@angular/material/snack-bar';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import { VodDetailsDownloadsService } from './vod-details-downloads.service';
import { provideAccountFullHeld } from '../account-full/testing/account-full-check.testing';
import { provideFilmNotAsked } from './vod-details-route.harness';
import { provideSheetCountriesNotRead } from '../xtream-sheet-countries.testing';

describe('VodDetailsRouteComponent', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let consoleDebugSpy: jest.SpyInstance | undefined;
    let consoleWarnSpy: jest.SpyInstance | undefined;
    const selectedItem = signal<XtreamVodDetails | null>(null);
    const isLoadingDetails = signal(false);
    const detailsError = signal<string | null>(null);
    const isFavorite = signal(false);
    const currentPlaylist = signal<{
        id: string;
        userAgent?: string;
        referrer?: string;
        origin?: string;
    } | null>(null);
    const vodStreams = signal<Partial<XtreamVodStream>[]>([]);
    const vodCategories = signal<Partial<XtreamCategory>[]>([]);
    const vodStreamsPlaylistId = signal<string | null>(null);
    const vodCategoriesPlaylistId = signal<string | null>(null);
    const selectionResets = signal(0);
    const fetchVodDetailsWithMetadata = jest.fn();
    const cancelDetailsRequest = jest.fn();
    const checkFavoriteStatus = jest.fn();
    const setSelectedItem = jest.fn();
    const toggleFavorite = jest.fn();
    const constructVodStreamUrl = jest
        .fn()
        .mockReturnValue('http://example.com/movie/650020.mp4');
    const addRecentItem = jest.fn();
    const downloads = signal([]);
    const getPlaybackPosition = jest.fn().mockResolvedValue(null);

    beforeEach(async () => {
        const consoleDebug = console.debug.bind(console);
        const consoleWarn = console.warn.bind(console);
        consoleDebugSpy = jest
            .spyOn(console, 'debug')
            .mockImplementation((...args: unknown[]) => {
                if (
                    args[0] === '[VodDetailsRoute]' ||
                    args[0] === '[VodDetailsPlayback]'
                ) {
                    return;
                }

                consoleDebug(...args);
            });
        consoleWarnSpy = jest
            .spyOn(console, 'warn')
            .mockImplementation((...args: unknown[]) => {
                if (
                    args[0] === '[VodDetailsRoute]' &&
                    args[1] === 'Deferring VOD details init: playlist not ready'
                ) {
                    return;
                }

                consoleWarn(...args);
            });

        selectedItem.set(null);
        isLoadingDetails.set(false);
        detailsError.set(null);
        isFavorite.set(false);
        currentPlaylist.set(null);
        vodStreams.set([]);
        vodCategories.set([]);
        vodStreamsPlaylistId.set(null);
        vodCategoriesPlaylistId.set(null);
        selectionResets.set(0);
        fetchVodDetailsWithMetadata.mockClear();
        cancelDetailsRequest.mockClear();
        checkFavoriteStatus.mockClear();
        setSelectedItem.mockClear();
        toggleFavorite.mockClear();
        constructVodStreamUrl.mockClear();
        addRecentItem.mockClear();
        getPlaybackPosition.mockClear();

        await TestBed.configureTestingModule({
            imports: [VodDetailsRouteComponent],
            providers: [
                provideAccountFullHeld(),
                provideFilmNotAsked(),
                provideSheetCountriesNotRead(),
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: of({
                            vodId: '650020',
                            categoryId: '235',
                        }),
                        snapshot: {
                            params: {
                                vodId: '650020',
                                categoryId: '235',
                            },
                        },
                    },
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
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        selectedItem,
                        isLoadingDetails,
                        detailsError,
                        detailsErrorStatus: signal(null),
                        detailsErrorCode: signal(null),
                        isFavorite,
                        currentPlaylist,
                        vodStreams,
                        vodCategories,
                        vodStreamsPlaylistId,
                        vodCategoriesPlaylistId,
                        selectionResets,
                        fetchVodDetailsWithMetadata,
                        cancelDetailsRequest,
                        checkFavoriteStatus,
                        setSelectedItem,
                        toggleFavorite,
                        constructVodStreamUrl,
                        addRecentItem,
                        // The catalog's positions (C145 d5), never read here.
                        positionsPlaylistId: signal(null),
                        positionsLoadState: signal('idle'),
                        playbackPositions: signal(new Map()),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        language: signal('en'),
                        ageRatingCountry: signal('auto'),
                        player: signal(VideoPlayer.Html5Player),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: signal(false),
                        downloads,
                        isDownloaded: jest.fn().mockReturnValue(false),
                        isDownloading: jest.fn().mockReturnValue(false),
                        isPaused: jest.fn().mockReturnValue(false),
                        getDownloadByContent: jest.fn(),
                        startDownload: jest.fn(),
                        getDownloadedFilePath: jest.fn(),
                        playDownload: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession: signal(null),
                        closeSession: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getPlaybackPosition,
                        savePlaybackPosition: jest
                            .fn()
                            .mockResolvedValue(undefined),
                    },
                },
                {
                    provide: MatSnackBar,
                    useValue: {
                        open: jest.fn(),
                    },
                },
                {
                    provide: Location,
                    useValue: {
                        back: jest.fn(),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    });

    afterEach(() => {
        consoleDebugSpy?.mockRestore();
        consoleWarnSpy?.mockRestore();
    });

    it('passes the route movie correction context to the actual detail menu', () => {
        currentPlaylist.set({ id: 'source-a' });
        selectedItem.set({
            stream_id: 650020,
            info: { name: 'Movie', tmdb_id: 603 },
            movie_data: { stream_id: 650020, name: 'FR - Movie (1999)' },
        } as unknown as XtreamVodDetails);
        fixture.detectChanges();
        const menu = fixture.debugElement.query(
            By.directive(VodMoreMenuComponent)
        );
        expect(menu.componentInstance.tmdbMatch()).toEqual({
            identity: {
                provider: 'xtream',
                playlistId: 'source-a',
                mediaType: 'movie',
                itemId: '650020',
                // C204 d: the list's name (the card's), not TMDB's or the
                // sheet's: the choice is kept for every copy of it.
                title: 'FR - Movie (1999)',
            },
            title: 'Movie',
            tmdbId: 603,
        });
        currentPlaylist.set({ id: 'source-b' });
        fixture.detectChanges();
        expect(menu.componentInstance.tmdbMatch().identity.playlistId).toBe(
            'source-b'
        );
    });

    it('notes the film as opened for its account, so its « NOUVEAU » leaves (idée 22, C106 A)', () => {
        localStorage.clear();
        currentPlaylist.set({ id: 'source-a' });
        fixture.detectChanges();

        const opened = TestBed.inject(OpenedSheetsService);
        expect([...opened.openedIds('source-a', 'movie')]).toEqual(['650020']);
        expect(opened.openedIds('source-b', 'movie').size).toBe(0);
        expect(opened.openedIds('source-a', 'series').size).toBe(0);
    });

    it('asks for its film again each time the store is emptied under it, what plays left alone', () => {
        currentPlaylist.set({ id: 'source-a' });
        fixture.detectChanges();
        expect(fetchVodDetailsWithMetadata).toHaveBeenCalledTimes(1);
        const close = jest.spyOn(
            fixture.componentInstance['playback'],
            'closeInlinePlayer'
        );

        for (const resets of [1, 2]) {
            selectionResets.set(resets);
            currentPlaylist.set({ id: 'source-a' });
            fixture.detectChanges();
            expect(fetchVodDetailsWithMetadata).toHaveBeenCalledTimes(
                1 + resets
            );
        }
        expect(fetchVodDetailsWithMetadata).toHaveBeenLastCalledWith(
            expect.objectContaining({ vodId: '650020' })
        );
        // The account's row read again is no reset: nothing more is asked.
        currentPlaylist.set({ id: 'source-a' });
        fixture.detectChanges();
        expect(fetchVodDetailsWithMetadata).toHaveBeenCalledTimes(3);
        expect(close).not.toHaveBeenCalled();
    });

    it('keeps the fallback visible and exposes actions when catalog playback fields are usable', () => {
        selectedItem.set({
            info: [],
            stream_id: 650020,
            name: 'Die Kühe sind Los! (2004) DE',
            stream_icon: 'https://example.com/cows.jpg',
            container_extension: 'mp4',
        } as XtreamVodDetails & {
            container_extension: string;
            name: string;
            stream_icon: string;
            stream_id: number;
        });
        vodStreams.set([
            {
                name: 'Die Kühe sind Los! (2004) DE',
                stream_id: 650020,
                stream_icon: 'https://example.com/cows.jpg',
                added: '1720000000',
                category_id: '235',
                container_extension: 'mp4',
                rating: 6.1,
                rating_imdb: '6.1',
            },
        ]);
        vodCategories.set([
            {
                category_id: '235',
                category_name: 'DE | DISNEY',
            },
        ]);

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.textContent).toContain('Die Kühe sind Los! (2004) DE');
        // 4.3: the old sheet's one line (common.tsx:45-63) — its warning
        // icon and its sentence — and no « Métadonnées du portail
        // indisponibles » chip beside the title any more.
        const note = host.querySelector('[data-testid="xtream-vod-fallback"]');
        expect(note?.textContent).toContain('XTREAM.DETAIL_FALLBACK.NOTE');
        expect(note?.getAttribute('role')).toBe('status');
        expect(
            note?.querySelector('mat-icon[svgicon="warning"]')
        ).not.toBeNull();
        expect(
            host.querySelector('[data-testid="xtream-vod-fallback-status"]')
        ).toBeNull();
        expect(host.textContent).not.toContain('XTREAM.DETAIL_FALLBACK.STATUS');
        expect(host.querySelector('button.play-btn')).not.toBeNull();
        expect(
            host.querySelector('[data-testid="vod-favorite-toggle"]')
        ).not.toBeNull();
        expect(
            host.querySelector('[data-testid="vod-download-start"]')
        ).toBeNull();
    });

    // C139 a (Hugo, 25 Nov 2026 at 15:52): « Réessayer » at the end of the
    // line asks the provider again, the sheet left as it is, greyed until
    // the answer is handled; the line's bubble says why it shows.
    it('retries the detail from the fallback line, greyed while it asks', async () => {
        selectedItem.set({
            info: [],
            stream_id: 650020,
            name: 'Die Kühe sind Los! (2004) DE',
        } as unknown as XtreamVodDetails);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const note = host.querySelector('[data-testid="xtream-vod-fallback"]');
        const button = note?.querySelector<HTMLButtonElement>(
            '[data-testid="xtream-vod-fallback-retry"]'
        );
        expect(button?.textContent?.trim()).toBe('RETRY');
        expect(button?.disabled).toBe(false);
        expect(
            note?.querySelector('[data-testid="xtream-vod-fallback-text"]')
                ?.textContent
        ).toBe('XTREAM.DETAIL_FALLBACK.NOTE');
        expect(note?.getAttribute('title')).toBe(
            'XTREAM.DETAIL_FALLBACK.REASON_NO_INFO'
        );

        let answer!: () => void;
        fetchVodDetailsWithMetadata.mockClear();
        fetchVodDetailsWithMetadata.mockReturnValueOnce(
            new Promise<void>((resolve) => (answer = resolve))
        );
        button?.click();
        fixture.detectChanges();

        expect(fetchVodDetailsWithMetadata).toHaveBeenCalledWith({
            vodId: '650020',
            categoryId: '235',
            refresh: true,
        });
        expect(button?.disabled).toBe(true);
        button?.click();
        expect(fetchVodDetailsWithMetadata).toHaveBeenCalledTimes(1);

        answer();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(button?.disabled).toBe(false);
    });

    // Seen in the exe on 22 Nov 2026 (« FR - The Odyssey (2026) », a title
    // its provider sent without metadata): the fallback sheet wrote the
    // provider's raw name. It now heads like the full sheet (`sheetHeading`):
    // « FR - » goes, the language becomes the first chip; a title without a
    // tag wears its category's (D1202).
    it('heads the fallback sheet like the full one: no « FR - », a language chip first', () => {
        const fallbackItem = (name: string) =>
            ({
                info: [],
                stream_id: 650020,
                name,
                container_extension: 'mkv',
            }) as XtreamVodDetails & {
                container_extension: string;
                name: string;
                stream_id: number;
            };
        currentPlaylist.set({ id: 'source-a' });
        vodCategoriesPlaylistId.set('source-a');
        vodCategories.set([
            {
                category_id: '235',
                category_name: 'VOD - RÉCEMMENT AJOUTER [FR]',
            },
        ]);
        selectedItem.set(fallbackItem('FR - The Odyssey (2026)'));
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const title = () =>
            host.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim();
        const firstChip = () =>
            host
                .querySelector('app-meta-chip')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim();
        expect(
            host.querySelector('[data-testid="xtream-vod-fallback"]')
        ).not.toBeNull();
        expect(title()).toBe('The Odyssey (2026)');
        expect(host.textContent).not.toContain('FR - The Odyssey');
        expect(firstChip()).toBe('FR');
        expect(
            host.querySelector('[data-test-id="detail-language"]')?.textContent
        ).toContain('FR');

        selectedItem.set(fallbackItem('Kramer vs. Kramer (1979)'));
        fixture.detectChanges();
        expect(title()).toBe('Kramer vs. Kramer (1979)');
        expect(firstChip()).toBe('FR');
    });

    // The home showcase's « Lire » (Hugo's choice C51 A, 17 Nov 2026): the
    // detail page presses its own primary button once the film is playable,
    // so a started film resumes, as the old Aurora's showcase did.
    describe('play on arrival', () => {
        const playable = (name: string) =>
            ({
                info: { name },
                stream_id: 650020,
                name,
                container_extension: 'mp4',
            }) as unknown as XtreamVodDetails;
        let primary: jest.SpyInstance;

        beforeEach(() => {
            primary = jest
                .spyOn(VodDetailsRouteComponent.prototype, 'onPrimaryAction')
                .mockResolvedValue(undefined);
        });

        afterEach(() => {
            primary.mockRestore();
            getPlaybackPosition.mockResolvedValue(null);
            window.history.replaceState(null, '');
        });

        /** Lets the saved-position read land, then renders again. */
        const settle = async (
            page: ComponentFixture<VodDetailsRouteComponent>
        ) => {
            for (let i = 0; i < 5; i++) await Promise.resolve();
            page.detectChanges();
            await page.whenStable();
        };
        const arriveToPlay = () => {
            window.history.replaceState(
                { navigationId: 2, playOnArrival: true },
                ''
            );
            currentPlaylist.set({ id: 'source-a' });
            const page = TestBed.createComponent(VodDetailsRouteComponent);
            page.detectChanges();
            return page;
        };

        it('presses the primary button once, when the film can play', async () => {
            const page = arriveToPlay();
            await settle(page);
            // Nothing playable yet: nothing pressed.
            expect(primary).not.toHaveBeenCalled();

            const film = playable('Movie');
            selectedItem.set(film);
            await settle(page);

            expect(primary).toHaveBeenCalledTimes(1);
            expect(primary).toHaveBeenCalledWith(film);
            // Served: Back then Forward opens the page, it does not play.
            expect(window.history.state).toEqual({ navigationId: 2 });

            selectedItem.set(playable('Movie, refreshed'));
            await settle(page);
            expect(primary).toHaveBeenCalledTimes(1);
        });

        it('waits for the saved position, so a started film resumes', async () => {
            // Every read of the saved position waits (the page may read it
            // more than once), until the answer lands for all of them.
            let answer!: (position: null) => void;
            const pending = new Promise<null>((resolve) => (answer = resolve));
            getPlaybackPosition.mockImplementation(() => pending);
            const page = arriveToPlay();
            selectedItem.set(playable('Movie'));
            await settle(page);
            // Playable, but where it was left is not known yet.
            expect(getPlaybackPosition).toHaveBeenCalledWith(
                'source-a',
                650020,
                'vod'
            );
            expect(primary).not.toHaveBeenCalled();

            answer(null);
            await settle(page);
            expect(primary).toHaveBeenCalledTimes(1);
        });

        it('serves only the film it was asked for, not one opened in its place', async () => {
            const page = arriveToPlay();
            await settle(page);
            // Another copy opens in the reused page before the first played.
            currentPlaylist.set({ id: 'source-b' });
            await settle(page);
            selectedItem.set(playable('Movie'));
            await settle(page);

            expect(primary).not.toHaveBeenCalled();
        });

        it('never plays on its own when opened another way', async () => {
            window.history.replaceState({ navigationId: 3 }, '');
            currentPlaylist.set({ id: 'source-a' });
            const page = TestBed.createComponent(VodDetailsRouteComponent);
            selectedItem.set(playable('Movie'));
            await settle(page);

            expect(primary).not.toHaveBeenCalled();
        });
    });

    // The Films showcase's download round (the old Aurora's `.heroRond`): the
    // page's downloads service presses this film's download once on arrival.
    it("starts the film's download once when Films' download round opened it", async () => {
        const start = jest
            .spyOn(VodDetailsDownloadsService.prototype, 'start')
            .mockResolvedValue(undefined);
        const desktop = TestBed.inject(DownloadsService) as unknown as {
            isAvailable: ReturnType<typeof signal<boolean>>;
        };
        desktop.isAvailable.set(true);
        Object.assign(desktop, { hasAuthoritativeDownloadList: signal(true) });
        window.history.replaceState(
            { navigationId: 2, downloadOnArrival: true },
            ''
        );
        try {
            currentPlaylist.set({ id: 'source-a' });
            const page = TestBed.createComponent(VodDetailsRouteComponent);
            const film = {
                info: { name: 'Movie' },
                stream_id: 650020,
                name: 'Movie',
                container_extension: 'mp4',
            } as unknown as XtreamVodDetails;
            selectedItem.set(film);
            for (let i = 0; i < 3; i++) {
                page.detectChanges();
                await page.whenStable();
            }

            expect(start).toHaveBeenCalledTimes(1);
            expect(start).toHaveBeenCalledWith(film);
            // Served: Back then Forward opens the page, it does not download.
            expect(window.history.state).toEqual({ navigationId: 2 });
        } finally {
            start.mockRestore();
            window.history.replaceState(null, '');
        }
    });

    // Idea 143: the phone has no disk of its own, its « Télécharger » is the PC's.
    it('on the phone, has its PC download the film, pause it and go on, and says how far it is', async () => {
        const pc = TestBed.inject(PcDownloadsService);
        jest.spyOn(pc, 'available').mockReturnValue(true);
        const start = jest
            .spyOn(pc, 'start')
            .mockResolvedValueOnce(null)
            .mockResolvedValue({ success: true });
        const pause = jest
            .spyOn(pc, 'pause')
            .mockResolvedValue({ success: true });
        const resume = jest
            .spyOn(pc, 'resume')
            .mockResolvedValueOnce(null)
            .mockResolvedValue({ success: false });
        const say = TestBed.inject(MatSnackBar).open as jest.Mock;
        say.mockClear();
        currentPlaylist.set({ id: 'source-a' });
        // Its size is known (idea 133): the PC's button stays short, without it.
        selectedItem.set({
            info: { name: 'Movie', bitrate: 3594, duration: '01:40:00' },
            stream_id: 650020,
            name: 'Movie',
            container_extension: 'mp4',
        } as unknown as XtreamVodDetails);
        const host = fixture.nativeElement as HTMLElement;
        const button = (testId: string) =>
            host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
        const press = async (testId: string) => {
            fixture.detectChanges();
            button(testId)?.click();
            await fixture.whenStable();
            fixture.detectChanges();
        };
        const chip = () =>
            host
                .querySelector('[data-test-id="detail-to-pc"]')
                ?.textContent?.trim();
        const comes = (
            status: 'queued' | 'downloading' | 'paused' | 'failed',
            percent: number | null = null
        ) => {
            pc['list'].set([
                {
                    id: 18,
                    playlistId: 'source-a',
                    contentType: 'vod',
                    xtreamId: 650020,
                    status,
                    percent,
                },
            ]);
            fixture.detectChanges();
        };

        fixture.detectChanges();
        // Its name whole under its round: the long one is its tooltip.
        expect(button('vod-download-start')?.textContent?.trim()).toBe(
            'DOWNLOADS.TO_PC_SHORT'
        );
        await press('vod-download-start');
        await press('vod-download-start');
        expect(start).toHaveBeenLastCalledWith(
            expect.objectContaining({
                playlistId: 'source-a',
                xtreamId: 650020,
                contentType: 'vod',
                url: 'http://example.com/movie/650020.mp4',
            })
        );

        comes('queued');
        expect(chip()).toBe('DOWNLOADS.PC_QUEUED');
        comes('downloading');
        expect(chip()).toBe('DOWNLOADS.PC_STARTED');
        comes('downloading', 43);
        expect(chip()).toBe('DOWNLOADS.PC_DOWNLOADING');
        expect(button('vod-download-start')).toBeNull();
        // A round with its name, as the row's others; no ring of its own.
        const named = () =>
            button('vod-download-progress')?.textContent?.trim();
        expect(host.querySelector('.download-ring')).toBeNull();
        expect(named()).toBe('DOWNLOADS.PAUSE');
        await press('vod-download-progress');
        expect(pause.mock.calls).toEqual([[18]]);
        comes('paused', 43);
        expect(chip()).toBe('DOWNLOADS.PC_PAUSED');
        // Never « Reprendre »: the big button beside it may say it already.
        expect(named()).toBe('DOWNLOADS.TO_PC_SHORT');
        await press('vod-download-progress');
        // Failed: the button is back, and goes on from where it stopped.
        comes('failed', 43);
        expect(chip()).toBe('DOWNLOADS.PC_FAILED');
        expect(button('vod-download-start')?.textContent).toContain(
            'DOWNLOADS.RETRY'
        );
        await press('vod-download-start');
        expect(resume.mock.calls).toEqual([[18], [18]]);
        expect(start).toHaveBeenCalledTimes(2);
        expect(say.mock.calls.map(([text]) => text)).toEqual([
            'DOWNLOADS.PC_SILENT',
            'DOWNLOADS.PC_ADDED',
            'DOWNLOADS.PC_SILENT',
            'DOWNLOADS.ACTION_FAILED',
        ]);

        // On the PC: its chip says it, nothing is left to ask.
        pc['list'].set([]);
        TestBed.inject(PcFilmsService)['list'].set([
            {
                id: 18,
                playlistId: 'source-a',
                contentType: 'vod',
                xtreamId: 650020,
                categoryId: 235,
                title: 'Movie',
            },
        ]);
        fixture.detectChanges();
        expect(
            host.querySelector('[data-test-id="detail-on-pc"]')
        ).not.toBeNull();
        expect(chip()).toBeUndefined();
        expect(button('vod-download-start')).toBeNull();
        expect(button('vod-download-progress')).toBeNull();
    });

    it('keeps the fallback visible for a minimal info object', () => {
        selectedItem.set({
            info: {
                name: 'Only a provider title',
                mpaa_rating: 'R',
            },
            stream_id: 650020,
            name: 'Catalog title',
            container_extension: 'mp4',
        } as unknown as XtreamVodDetails);
        vodStreams.set([
            {
                name: 'Catalog title',
                stream_id: 650020,
                container_extension: 'mp4',
            },
        ]);

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(
            host.querySelector('[data-testid="xtream-vod-fallback"]')
        ).not.toBeNull();
        expect(host.querySelector('button.play-btn')).not.toBeNull();
        expect(
            host.querySelector('app-age-rating-chip')?.textContent
        ).toContain('R · US');
    });

    it('reveals fallback actions when async catalog recovery adds a source', () => {
        selectedItem.set({
            info: [],
            stream_id: 650020,
            container_extension: null,
        } as unknown as XtreamVodDetails);

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(
            host.querySelector<HTMLButtonElement>('button.play-btn')?.disabled
        ).toBe(true);
        expect(
            host.querySelector('[data-testid="vod-favorite-toggle"]')
        ).not.toBeNull();

        selectedItem.set({
            info: [],
            stream_id: 650020,
            container_extension: 'mkv',
        } as unknown as XtreamVodDetails);
        fixture.detectChanges();

        expect(host.querySelector('button.play-btn')).not.toBeNull();
        expect(
            host.querySelector('[data-testid="vod-favorite-toggle"]')
        ).not.toBeNull();
    });

    it('keeps the full Xtream detail view when usable metadata exists', () => {
        selectedItem.set({
            info: {
                kinopoisk_url: '',
                tmdb_id: 228203,
                name: 'City of McFarland (2015)',
                o_name: 'City of McFarland (2015)',
                cover_big: 'https://example.com/poster-big.jpg',
                movie_image: 'https://example.com/poster.jpg',
                releasedate: '2015-02-20',
                episode_run_time: 129,
                youtube_trailer: '',
                director: 'Niki Caro',
                actors: 'Kevin Costner',
                cast: 'Kevin Costner',
                description: 'A populated description',
                plot: 'A populated plot',
                age: '',
                mpaa_rating: 'R',
                rating_count_kinopoisk: 0,
                country: 'English',
                genre: 'Drama',
                backdrop_path: ['https://example.com/backdrop.jpg'],
                duration_secs: 7744,
                duration: '02:09:04',
                video: ['H.264'],
                audio: ['AAC'],
                bitrate: 6251,
                rating: 7.455,
                rating_imdb: '7.455',
                rating_kinopoisk: '7.455',
            },
            movie_data: {
                stream_id: 650020,
                name: 'City of McFarland (2015) DE',
                added: '1750671180',
                category_id: '235',
                container_extension: 'mkv',
                custom_sid: null,
                direct_source: '',
            },
        });

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.textContent).toContain('City of McFarland (2015)');
        // The old Aurora's « Title (2015) »: the year once, beside the
        // heading, with no space inside its brackets; the provider's own
        // « (2015) » tag leaves the heading.
        expect(
            host.querySelector('app-content-hero h1')?.textContent?.trim()
        ).toBe('City of McFarland');
        expect(
            host.querySelector('[data-test-id="detail-year"]')?.textContent
        ).toBe('(2015)');
        expect(
            host
                .querySelector('app-content-hero .details__heading')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        ).toBe('City of McFarland (2015)');
        expect(
            host.querySelector('[data-testid="xtream-vod-fallback"]')
        ).toBeNull();
        expect(host.querySelector('button.play-btn')).not.toBeNull();
        expect(
            host.querySelector('app-age-rating-chip')?.textContent
        ).toContain('R · US');
        // The old sheet's chips, in its order (fiche-film.md:396): the
        // genres, « ★ » with one decimal, the duration, then IPTVnator's age
        // and country, and the file's extension last.
        const chips = Array.from(
            host.querySelectorAll(
                'app-content-hero .details__tags app-meta-chip'
            )
        ).map((chip) => chip.textContent?.replace(/\s+/g, ' ').trim());
        expect(chips).toEqual([
            'Drama',
            '★ 7.5',
            'PORTALS.DETAIL.DURATION_CHIP_HOURS_MINUTES',
            'R · US',
            'English',
            // Idea 5: the provider's scan, the codec and the bit rate here,
            // just before the extension (the old order, fiche-film.md:163).
            'H.264',
            '6.3 Mb/s',
            '.mkv',
        ]);
        // Kinopoisk's, under the buttons, is written as the « ★ » is.
        expect(
            host.querySelector('.details__meta-item .value')?.textContent
        ).toBe('7.5');
    });

    // Window 4's « Tu regardes » (idea 24, c938a8c80): the pause screen
    // recalls the film's summary and its year, as the sheet reads them.
    it('hands the pause screen the summary and the year the sheet reads', () => {
        selectedItem.set({
            info: {
                name: 'City of McFarland (2015)',
                releasedate: '2015-02-20',
                description: 'A populated description',
                plot: 'A populated plot',
            },
            movie_data: { stream_id: 650020, name: 'City of McFarland (2015)' },
        } as unknown as XtreamVodDetails);
        expect(fixture.componentInstance.pauseDetails()).toEqual({
            overview: 'A populated description',
            year: '2015',
        });

        // The plot behind a stand-in description; nothing for the
        // provider's empty date.
        selectedItem.set({
            info: {
                name: 'Movie',
                releasedate: '0000-00-00',
                description: 'N/A',
                plot: 'The plot',
            },
            movie_data: { stream_id: 650020, name: 'Movie' },
        } as unknown as XtreamVodDetails);
        expect(fixture.componentInstance.pauseDetails()).toEqual({
            overview: 'The plot',
            year: null,
        });

        selectedItem.set({
            info: { name: 'Movie', releasedate: 'N/A', description: '' },
            movie_data: { stream_id: 650020, name: 'Movie' },
        } as unknown as XtreamVodDetails);
        expect(fixture.componentInstance.pauseDetails()).toEqual({
            overview: null,
            year: null,
        });
    });

    // Seen in the exe on 23 Nov 2026: the card read « Avengers Endgame
    // Encore (2026) », its sheet « Avengers Endgame Encore 2026 (1970) ».
    it("heads the sheet like its card when the detail's name states another year", () => {
        selectedItem.set({
            info: {
                name: 'Avengers Endgame Encore 2026 (1970)',
                description: 'A populated description',
                movie_image: 'https://example.com/poster.jpg',
            },
            movie_data: {
                stream_id: 650020,
                name: 'FR - Avengers Endgame Encore (2026)',
                added: '1750671180',
                category_id: '235',
                container_extension: 'mkv',
                custom_sid: null,
                direct_source: '',
            },
        } as unknown as XtreamVodDetails);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(
            host.querySelector('app-content-hero h1')?.textContent?.trim()
        ).toBe('Avengers Endgame Encore (2026)');
        expect(host.textContent).not.toContain('1970');
    });

    it('writes the genres in one chip, a comma between them', () => {
        selectedItem.set({
            info: {
                name: 'Two Genres',
                description: 'A populated description',
                movie_image: 'https://example.com/poster.jpg',
                genre: 'Drama / Thriller',
            },
            movie_data: {
                stream_id: 650020,
                name: 'Two Genres',
                added: '1750671180',
                category_id: '235',
                container_extension: 'mkv',
                custom_sid: null,
                direct_source: '',
            },
        } as unknown as XtreamVodDetails);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const first = host.querySelector(
            'app-content-hero .details__tags app-meta-chip'
        ) as HTMLElement;
        // « Drama, Thriller », as the old sheet wrote them (MDP:459).
        expect(first.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            'Drama, Thriller'
        );
    });

    it('shows the quality the provider scanned before the extension, in the old order, the size as a hint', () => {
        selectedItem.set({
            info: {
                name: 'A Scanned Film',
                description: 'A populated description',
                movie_image: 'https://example.com/poster.jpg',
                video: {
                    codec_name: 'hevc',
                    width: 3840,
                    height: 1600,
                    avg_frame_rate: '24000/1001',
                },
                bitrate: 8200,
            },
            movie_data: {
                stream_id: 650020,
                name: 'A Scanned Film',
                added: '1750671180',
                category_id: '235',
                container_extension: 'mkv',
                custom_sid: null,
                direct_source: '',
            },
        } as unknown as XtreamVodDetails);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const chips = Array.from(
            host.querySelectorAll(
                'app-content-hero .details__tags app-meta-chip'
            )
        ).map((chip) => chip.textContent?.replace(/\s+/g, ' ').trim());
        // No age chip for a film without a rating (C107 A, Hugo, 23 Nov 2026).
        expect(chips).toEqual([
            '4K',
            'H.265',
            '8.2 Mb/s',
            'PORTALS.DETAIL.FRAME_RATE_CHIP',
            '.mkv',
        ]);
        expect(
            host.querySelector('[data-test-id="age-rating-chip"]')
        ).toBeNull();
        expect(
            host
                .querySelector('[data-test-id="detail-resolution"]')
                ?.getAttribute('title')
        ).toBe('3840×1600 px');
    });

    it('renders usable metadata when backdrop_path is absent at runtime', () => {
        selectedItem.set({
            info: {
                name: 'Metadata Without Backdrop',
                description: 'A populated description',
                movie_image: 'https://example.com/poster.jpg',
            },
            movie_data: {
                stream_id: 650020,
                name: 'Metadata Without Backdrop',
                added: '1750671180',
                category_id: '235',
                container_extension: 'mkv',
                custom_sid: null,
                direct_source: '',
            },
        } as unknown as XtreamVodDetails);

        expect(() => fixture.detectChanges()).not.toThrow();

        const hero = fixture.debugElement.query(
            By.directive(ContentHeroComponent)
        ).componentInstance as ContentHeroComponent;
        expect(hero.backdropUrl()).toBeUndefined();
    });

    // Piste 3 (Hugo, 27 Nov 2026 at 12:52: « Piste 3, oui »).
    it('tries cover_big, then the card’s poster, when the film’s poster breaks', () => {
        selectedItem.set({
            info: {
                name: 'Broken Poster',
                description: 'A populated description',
                movie_image: 'https://example.com/broken.jpg',
                cover_big: 'https://example.com/cover-big.jpg',
            },
            movie_data: {
                stream_id: 650020,
                name: 'Broken Poster',
                added: '1750671180',
                category_id: '235',
                container_extension: 'mkv',
                custom_sid: null,
                direct_source: '',
            },
        } as unknown as XtreamVodDetails);
        // The card the sheet was opened from, in this account's list.
        currentPlaylist.set({ id: 'playlist-1' });
        vodStreamsPlaylistId.set('playlist-1');
        vodStreams.set([
            {
                name: 'Broken Poster',
                stream_id: 650020,
                stream_icon: 'https://example.com/card.jpg',
                category_id: '235',
                container_extension: 'mkv',
            },
        ]);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const poster = () =>
            host.querySelector(
                'app-content-hero .poster img.poster__image'
            ) as HTMLImageElement | null;
        expect(poster()?.getAttribute('src')).toBe(
            'https://example.com/broken.jpg'
        );
        poster()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(poster()?.getAttribute('src')).toBe(
            'https://example.com/cover-big.jpg'
        );
        poster()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(poster()?.getAttribute('src')).toBe(
            'https://example.com/card.jpg'
        );
        poster()?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(poster()).toBeNull();
    });

    it('invalidates an in-flight detail request on teardown', () => {
        fixture.componentInstance.ngOnDestroy();

        expect(cancelDetailsRequest).toHaveBeenCalledTimes(1);
    });
});
