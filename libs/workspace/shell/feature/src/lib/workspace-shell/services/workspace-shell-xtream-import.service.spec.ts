import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActionsSubject } from '@ngrx/store';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    OpenPlayerService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import type { Playlist } from '@iptvnator/shared/interfaces';
import {
    AURORA_LOADING_SCREEN_DELAY_MS,
    AURORA_LOADING_SCREEN_MIN_VISIBLE_MS,
} from './helpers/aurora-loading-screen';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';

describe('WorkspaceShellXtreamImportService', () => {
    it('re-words the phase after a runtime language switch', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellXtreamImportService,
                {
                    provide: XtreamStore,
                    useValue: {
                        activeImportContentType: signal(null),
                        activeImportCurrentCount: signal(0),
                        activeImportTotalCount: signal(0),
                        currentImportPhase: signal('loading-live'),
                        isCancellingImport: signal(false),
                    },
                },
                {
                    provide: PlaylistRefreshActionService,
                    useValue: { refreshPreparation: signal(null) },
                },
                { provide: RuntimeCapabilitiesService, useValue: {} },
                { provide: WorkspaceShellRouteStateService, useValue: {} },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            WORKSPACE: { SHELL: { XTREAM_IMPORT_LOADING: 'Fetching' } },
        });
        translate.setTranslation('ru', {
            WORKSPACE: { SHELL: { XTREAM_IMPORT_LOADING: 'Загрузка' } },
        });
        translate.use('en');
        // The shell provides this service, so it outlives the Settings
        // visit where the language is switched.
        const service = TestBed.inject(WorkspaceShellXtreamImportService);

        expect(service.xtreamImportPhaseLabel()).toBe('Fetching');

        translate.use('ru');

        expect(service.xtreamImportPhaseLabel()).toBe('Загрузка');
    });

    describe('import overlay visibility', () => {
        const activeImportSessionId = signal<string | null>(null);
        const isCancellingImport = signal(false);
        const runtime = { isElectron: false };
        const isImporting = signal(false);
        const isFirstImport = signal(true);
        const activeImportContentType = signal<
            'live' | 'vod' | 'series' | null
        >(null);
        const activeImportCurrentCount = signal(0);
        const activeImportTotalCount = signal(0);
        const currentImportPhase = signal<string | null>(null);
        const refreshPreparation = signal<{
            playlistId: string;
            phase?: string;
            current?: number;
            total?: number;
        } | null>(null);
        const isRefreshWorking = signal(false);
        const account = { provider: 'xtreams', playlistId: 'portal-1' };
        const currentContext = signal<typeof account | null>(account);
        const currentSection = signal('vod');
        type LoadState = 'idle' | 'loading' | 'ready' | 'error';
        /** An import's start: every type loading, as the store sets it. */
        const allLoading = {
            live: 'loading',
            vod: 'loading',
            series: 'loading',
        } as const;
        const contentLoadStateByType = signal<{
            live: LoadState;
            vod: LoadState;
            series: LoadState;
        }>(allLoading);
        const allReady = {
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        } as const;
        let actions: ActionsSubject;
        let service: WorkspaceShellXtreamImportService;

        beforeEach(() => {
            jest.useFakeTimers();
            activeImportSessionId.set(null);
            isCancellingImport.set(false);
            runtime.isElectron = false;
            isImporting.set(false);
            isFirstImport.set(true);
            activeImportContentType.set(null);
            activeImportCurrentCount.set(0);
            activeImportTotalCount.set(0);
            currentImportPhase.set(null);
            refreshPreparation.set(null);
            isRefreshWorking.set(false);
            currentContext.set(account);
            currentSection.set('vod');
            contentLoadStateByType.set(allLoading);
            actions = new ActionsSubject();
            TestBed.configureTestingModule({
                imports: [TranslateModule.forRoot()],
                providers: [
                    WorkspaceShellXtreamImportService,
                    { provide: ActionsSubject, useValue: actions },
                    {
                        provide: XtreamStore,
                        useValue: {
                            activeImportSessionId,
                            isCancellingImport,
                            isImporting,
                            isFirstImport,
                            contentLoadStateByType,
                            contentInitBlockReason: signal(null),
                            activeImportContentType,
                            activeImportCurrentCount,
                            activeImportTotalCount,
                            currentImportPhase,
                            currentPlaylist: signal(null),
                            liveStreams: signal([]),
                            vodStreams: signal([]),
                            serialStreams: signal([]),
                            // The store drops the session at the click.
                            cancelImport: async () =>
                                activeImportSessionId.set(null),
                        },
                    },
                    {
                        provide: PlaylistRefreshActionService,
                        useValue: {
                            refreshPreparation,
                            isWorking: isRefreshWorking,
                        },
                    },
                    {
                        provide: RuntimeCapabilitiesService,
                        useValue: runtime,
                    },
                    {
                        provide: WorkspaceShellRouteStateService,
                        useValue: {
                            currentRoute: signal({ kind: 'xtreams' }),
                            currentContext,
                            currentSection,
                        },
                    },
                ],
            });
            service = TestBed.inject(WorkspaceShellXtreamImportService);
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        /** Lets the delay effect react, then advances the fake clock. */
        function advance(ms: number): void {
            TestBed.tick();
            jest.advanceTimersByTime(ms);
            TestBed.tick();
        }

        // Hugo, 19 Dec 2026 at 01:12: IPTVnator's card, which covered the
        // window past 300 ms, is gone; the page under it shows its own wait.
        it('covers nothing for a saved-catalog read, however long it takes', () => {
            // The session starts and only reads SQLite ('loading-cached'
            // leaves isImporting false).
            activeImportSessionId.set('session-1');
            for (const ms of [0, 300, AURORA_LOADING_SCREEN_DELAY_MS, 60_000]) {
                advance(ms);
                expect(service.showAuroraLoadingScreen()).toBe(false);
            }

            activeImportSessionId.set(null);
            advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
            expect(service.showAuroraLoadingScreen()).toBe(false);
        });

        it('shows the loading screen once a remote import outlasts 450 ms', () => {
            activeImportSessionId.set('session-1');
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(false);

            // A remote phase marks the session as a real import: new
            // content, so Aurora's screen.
            isImporting.set(true);
            advance(AURORA_LOADING_SCREEN_DELAY_MS - 1);
            expect(service.showAuroraLoadingScreen()).toBe(false);

            advance(1);
            expect(service.showAuroraLoadingScreen()).toBe(true);
        });

        /** A remote import from the start, finished after `ms`. */
        function remoteImport(ms: number): void {
            activeImportSessionId.set('session-1');
            isImporting.set(true);
            // Effects run between the two steps, as they do in the app
            // right after the screen's delay.
            advance(Math.min(ms, AURORA_LOADING_SCREEN_DELAY_MS));
            advance(Math.max(0, ms - AURORA_LOADING_SCREEN_DELAY_MS));
            isImporting.set(false);
            activeImportSessionId.set(null);
            advance(0);
        }

        it('shows nothing at all for a remote import done within 450 ms', () => {
            activeImportSessionId.set('session-1');
            isImporting.set(true);
            advance(AURORA_LOADING_SCREEN_DELAY_MS - 1);
            expect(service.showAuroraLoadingScreen()).toBe(false);
            isImporting.set(false);
            activeImportSessionId.set(null);
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(false);

            advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
            expect(service.showAuroraLoadingScreen()).toBe(false);
        });

        it('keeps the screen up 1 400 ms at least, ending on "ready"', () => {
            remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 50);
            // Up for 50 ms only: "ready" holds the rest of the 1 400 ms.
            const rest = 1_400 - 50;
            expect(service.isAuroraLoadingReady()).toBe(true);
            expect(service.showAuroraLoadingScreen()).toBe(true);

            advance(rest - 1);
            expect(service.showAuroraLoadingScreen()).toBe(true);
            advance(1);
            expect(service.showAuroraLoadingScreen()).toBe(false);
            expect(service.isAuroraLoadingReady()).toBe(false);
        });

        it('restarts the delay for the next import', () => {
            remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 50);
            advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
            expect(service.showAuroraLoadingScreen()).toBe(false);

            activeImportSessionId.set('session-2');
            isImporting.set(true);
            advance(0);
            advance(AURORA_LOADING_SCREEN_DELAY_MS - 1);
            expect(service.showAuroraLoadingScreen()).toBe(false);
            advance(1);
            expect(service.showAuroraLoadingScreen()).toBe(true);
        });

        // Hugo, 22 Dec 2026 (C628 B): 900 ms were a wait at each new account.
        it('holds "ready" 300 ms after a long load', () => {
            remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 5_000);
            expect(service.isAuroraLoadingReady()).toBe(true);

            advance(300 - 1);
            expect(service.showAuroraLoadingScreen()).toBe(true);
            expect(service.workRing()).toBeNull();
            advance(1);
            expect(service.showAuroraLoadingScreen()).toBe(false);
            // Nor does the bar's ring come up behind it.
            expect(service.workRing()).toBeNull();
        });

        it('shows the screen at once for an account added in this session', () => {
            actions.next(
                PlaylistActions.addPlaylist({
                    playlist: { _id: 'portal-1' } as Playlist,
                })
            );
            activeImportSessionId.set('session-1');
            isImporting.set(true);
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(true);

            // Once its first loading is over, the usual delay again.
            isImporting.set(false);
            activeImportSessionId.set(null);
            advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
            expect(service.showAuroraLoadingScreen()).toBe(false);
            activeImportSessionId.set('session-2');
            isImporting.set(true);
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(false);
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showAuroraLoadingScreen()).toBe(true);
        });

        it('ignores an account added that is not the one shown', () => {
            actions.next(
                PlaylistActions.addPlaylist({
                    playlist: { _id: 'portal-2' } as Playlist,
                })
            );
            activeImportSessionId.set('session-1');
            isImporting.set(true);
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(false);
        });

        it('"Continuer sans attendre" hides it until the import ends, on every screen', () => {
            activeImportSessionId.set('session-1');
            isImporting.set(true);
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showAuroraLoadingScreen()).toBe(true);

            service.continueWithoutWaiting();
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(false);
            // The import goes on; another section, then back: still hidden.
            currentSection.set('series');
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showAuroraLoadingScreen()).toBe(false);
            currentSection.set('vod');
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showAuroraLoadingScreen()).toBe(false);

            // Over: the next import gets the screen again.
            isImporting.set(false);
            activeImportSessionId.set(null);
            advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
            remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 50);
            expect(service.showAuroraLoadingScreen()).toBe(true);
        });

        // The store drops the session at the click; the provider's requests
        // may still take their time to stop.
        it('"Arrêter la synchronisation" closes it at the click, and nothing comes back when the import ends', () => {
            activeImportSessionId.set('session-1');
            isImporting.set(true);
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showAuroraLoadingScreen()).toBe(true);

            activeImportSessionId.set(null);
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(false);

            isImporting.set(false);
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(false);
        });

        it.each([
            { where: 'on the PC', pc: true, app: false, offered: true },
            {
                where: 'in the phone app (4.18)',
                pc: false,
                app: true,
                offered: true,
            },
            {
                where: 'never in a browser',
                pc: false,
                app: false,
                offered: false,
            },
        ])(
            'offers « Arrêter la synchronisation » $where',
            ({ pc, app, offered }) => {
                runtime.isElectron = pc;
                const phone = globalThis as { AuroraPhone?: unknown };
                if (app) phone.AuroraPhone = { tell: jest.fn() };
                try {
                    expect(service.canCancelXtreamImport()).toBe(false);
                    activeImportSessionId.set('session-1');
                    expect(service.canCancelXtreamImport()).toBe(offered);
                    isCancellingImport.set(true);
                    expect(service.canCancelXtreamImport()).toBe(false);
                } finally {
                    delete phone.AuroraPhone;
                }
            }
        );

        it('"Ouvrir Aurora" closes the ready screen at once', () => {
            remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 50);
            expect(service.isAuroraLoadingReady()).toBe(true);

            service.continueWithoutWaiting();
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(false);
        });

        // Seen on 24 Dec 2026, a phone 3 runs out of 10: an episode started right
        // after its page reloaded, then this screen over the player's buttons.
        describe('never over an open player (DEFAUT-TEL-CHARGEMENT-SUR-LECTEUR)', () => {
            const isPlayerOpen = signal(false);

            beforeEach(() => {
                isPlayerOpen.set(false);
                TestBed.inject(OpenPlayerService).follow(isPlayerOpen);
            });

            function startImport(): void {
                activeImportSessionId.set('session-1');
                isImporting.set(true);
            }

            it('stays away until the import ends, the ring saying the rest, even once the player closes; the next import gets it again', () => {
                isPlayerOpen.set(true);
                startImport();
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                expect(service.showAuroraLoadingScreen()).toBe(false);
                expect(service.workRing()).not.toBeNull();

                isPlayerOpen.set(false);
                advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
                expect(service.showAuroraLoadingScreen()).toBe(false);

                isImporting.set(false);
                activeImportSessionId.set(null);
                advance(0);
                expect(service.showAuroraLoadingScreen()).toBe(false);
                advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
                remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 50);
                expect(service.showAuroraLoadingScreen()).toBe(true);
            });

            it('goes at once, loading or ready, when a player opens under it', () => {
                startImport();
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                expect(service.showAuroraLoadingScreen()).toBe(true);
                isPlayerOpen.set(true);
                advance(0);
                expect(service.showAuroraLoadingScreen()).toBe(false);

                isPlayerOpen.set(false);
                isImporting.set(false);
                activeImportSessionId.set(null);
                advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
                remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 50);
                expect(service.isAuroraLoadingReady()).toBe(true);
                expect(service.showAuroraLoadingScreen()).toBe(true);
                isPlayerOpen.set(true);
                advance(0);
                expect(service.showAuroraLoadingScreen()).toBe(false);
            });

            it('still opens from the ring, the player open', () => {
                isPlayerOpen.set(true);
                startImport();
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                service.openLoadingScreen();
                advance(0);
                expect(service.showAuroraLoadingScreen()).toBe(true);
                advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
                expect(service.showAuroraLoadingScreen()).toBe(true);
            });
        });

        describe('the bar’s ring, the pages left free (idea 111)', () => {
            const ring = () => service.workRing();
            const isCovered = () => service.showAuroraLoadingScreen();

            it('says one work from a refresh’s preparation to the end of its import, never going back nor covering a page', () => {
                contentLoadStateByType.set(allReady);
                refreshPreparation.set({
                    playlistId: 'portal-1',
                    phase: 'deleting-content',
                    current: 3,
                    total: 4,
                });
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                expect(isCovered()).toBe(false);
                // Three quarters of the first of four steps.
                expect(ring()).toEqual({
                    percent: 18,
                    label: 'WORKSPACE.SHELL.XTREAM_REFRESH_DELETING_CONTENT',
                });

                // The import's session opens; the provider is asked for the
                // account, with no phase yet, however long it takes.
                isFirstImport.set(false);
                contentLoadStateByType.set(allLoading);
                activeImportSessionId.set('session-1');
                refreshPreparation.set(null);
                advance(60_000);
                expect(ring()).toEqual({
                    percent: 25,
                    label: 'WORKSPACE.SHELL.UPDATING',
                });

                // The open page's own content still waits, uncovered.
                currentSection.set('series');
                isImporting.set(true);
                currentImportPhase.set('loading-series');
                activeImportContentType.set('series');
                activeImportCurrentCount.set(1);
                activeImportTotalCount.set(2);
                advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
                expect(isCovered()).toBe(false);
                expect(ring()).toEqual({
                    percent: 37,
                    label: 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING',
                });

                activeImportSessionId.set(null);
                isImporting.set(false);
                activeImportContentType.set(null);
                advance(AURORA_LOADING_SCREEN_DELAY_MS - 1);
                expect(ring()?.percent).toBe(37);
                advance(1);
                expect(ring()).toBeNull();
                expect(isCovered()).toBe(false);
            });

            it('turns without a number for an update in place, 450 ms after its start and as long after its end', () => {
                isRefreshWorking.set(true);
                advance(AURORA_LOADING_SCREEN_DELAY_MS - 1);
                expect(ring()).toBeNull();
                advance(1);
                expect(ring()).toEqual({
                    percent: null,
                    label: 'WORKSPACE.SHELL.UPDATING',
                });

                // A page opened meanwhile reads its saved catalog: no number.
                activeImportSessionId.set('session-1');
                advance(0);
                expect(ring()?.percent).toBeNull();
                activeImportSessionId.set(null);

                isRefreshWorking.set(false);
                advance(AURORA_LOADING_SCREEN_DELAY_MS - 1);
                expect(ring()).not.toBeNull();
                advance(1);
                expect(ring()).toBeNull();
            });

            it('opens the loading screen over any page, which gives way to the ring again, then ends with the work', () => {
                // A first import, left for Home.
                currentContext.set(null);
                currentSection.set('dashboard');
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                const ringAt = Date.now();
                advance(5_000);
                expect(isCovered()).toBe(false);
                expect(ring()?.percent).toBe(0);

                service.openLoadingScreen();
                advance(0);
                expect(isCovered()).toBe(true);
                expect(ring()).toBeNull();
                // It counts its seconds from the ring's.
                expect(service.auroraLoadingShownAt()).toBe(ringAt);

                service.continueWithoutWaiting();
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                expect(isCovered()).toBe(false);
                expect(ring()?.percent).toBe(0);

                service.openLoadingScreen();
                advance(0);
                expect(isCovered()).toBe(true);
                contentLoadStateByType.set(allReady);
                activeImportSessionId.set(null);
                isImporting.set(false);
                advance(0);
                expect(service.isAuroraLoadingReady()).toBe(true);
                advance(300);
                expect(isCovered()).toBe(false);
                expect(ring()).toBeNull();

                // Asked for that work only: the next one gets its ring.
                activeImportSessionId.set('session-2');
                isImporting.set(true);
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                expect(isCovered()).toBe(false);
                expect(ring()).not.toBeNull();
            });

            it('goes at once with "Arrêter la synchronisation", and does not come back while the requests stop', () => {
                currentContext.set(null);
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                service.openLoadingScreen();
                advance(0);
                expect(isCovered()).toBe(true);

                service.cancelXtreamImport();
                advance(0);
                expect(isCovered()).toBe(false);
                expect(ring()).toBeNull();
                advance(60_000);
                expect(isCovered()).toBe(false);
                expect(ring()).toBeNull();
            });
        });

        it('shows the loading screen at once when a long saved-catalog read turns into an import', () => {
            activeImportSessionId.set('session-1');
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showAuroraLoadingScreen()).toBe(false);

            // The wait has already outlasted the delay.
            isImporting.set(true);
            advance(0);
            expect(service.showAuroraLoadingScreen()).toBe(true);
        });

        it('covers nothing for a saved-catalog read while another playlist prepares a refresh', () => {
            refreshPreparation.set({ playlistId: 'other-playlist' });
            activeImportSessionId.set('session-1');
            advance(0);
            advance(60_000);
            expect(service.showAuroraLoadingScreen()).toBe(false);
        });

        describe('never over a page that already has its content (3R-CHARGEMENT-PAR-DESSUS-FILMS-F5)', () => {
            /** A new account whose Films came first, its Séries still on the way. */
            function newAccountFilmsFirst(): void {
                actions.next(
                    PlaylistActions.addPlaylist({
                        playlist: { _id: 'portal-1' } as Playlist,
                    })
                );
                contentLoadStateByType.set({
                    live: 'ready',
                    vod: 'ready',
                    series: 'loading',
                });
                activeImportSessionId.set('session-1');
                // The web publishes its first phase for the Séries only.
                isImporting.set(true);
            }

            it('keeps Films uncovered while the import brings the Séries', () => {
                newAccountFilmsFirst();
                advance(0);
                expect(service.showAuroraLoadingScreen()).toBe(false);
                advance(
                    AURORA_LOADING_SCREEN_DELAY_MS +
                        AURORA_LOADING_SCREEN_MIN_VISIBLE_MS
                );
                expect(service.showAuroraLoadingScreen()).toBe(false);
            });

            it('still shows it on the Séries, which wait, and on the search', () => {
                newAccountFilmsFirst();
                currentSection.set('series');
                advance(0);
                expect(service.showAuroraLoadingScreen()).toBe(true);

                service.continueWithoutWaiting();
                isImporting.set(false);
                activeImportSessionId.set(null);
                advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
                contentLoadStateByType.set({
                    live: 'ready',
                    vod: 'ready',
                    series: 'loading',
                });
                currentSection.set('search');
                activeImportSessionId.set('session-2');
                isImporting.set(true);
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                expect(service.showAuroraLoadingScreen()).toBe(true);
            });

            it('stays up, once up, while the page shown gets its content', () => {
                actions.next(
                    PlaylistActions.addPlaylist({
                        playlist: { _id: 'portal-1' } as Playlist,
                    })
                );
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                advance(0);
                expect(service.showAuroraLoadingScreen()).toBe(true);

                // Films ready, the Séries go on: the same screen carries on.
                contentLoadStateByType.set({
                    live: 'ready',
                    vod: 'ready',
                    series: 'loading',
                });
                advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
                expect(service.showAuroraLoadingScreen()).toBe(true);
                expect(service.isAuroraLoadingReady()).toBe(false);

                contentLoadStateByType.set({
                    live: 'ready',
                    vod: 'ready',
                    series: 'ready',
                });
                isImporting.set(false);
                activeImportSessionId.set(null);
                advance(0);
                expect(service.isAuroraLoadingReady()).toBe(true);
            });

            /** An import running past the delay over `section`. */
            function importOver(
                section: string,
                states: {
                    live: LoadState;
                    vod: LoadState;
                    series: LoadState;
                }
            ): void {
                contentLoadStateByType.set(states);
                currentSection.set(section);
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
            }

            it('keeps the Séries uncovered once they are in, the Films still on the way', () => {
                importOver('series', {
                    live: 'loading',
                    vod: 'loading',
                    series: 'ready',
                });
                expect(service.showAuroraLoadingScreen()).toBe(false);
            });

            it('keeps Direct uncovered once its channels are in', () => {
                importOver('live', {
                    live: 'ready',
                    vod: 'loading',
                    series: 'loading',
                });
                expect(service.showAuroraLoadingScreen()).toBe(false);
            });

            it('keeps the search uncovered once every type is in', () => {
                importOver('search', {
                    live: 'ready',
                    vod: 'ready',
                    series: 'ready',
                });
                expect(service.showAuroraLoadingScreen()).toBe(false);
            });

            it('counts its least time from when it went up, not from the end of the delay under it', () => {
                actions.next(
                    PlaylistActions.addPlaylist({
                        playlist: { _id: 'portal-1' } as Playlist,
                    })
                );
                activeImportSessionId.set('session-1');
                isImporting.set(true);
                advance(0);
                expect(service.showAuroraLoadingScreen()).toBe(true);

                // The delay ends while the screen is up, then the import.
                const upFor = AURORA_LOADING_SCREEN_DELAY_MS + 50;
                advance(upFor);
                isImporting.set(false);
                activeImportSessionId.set(null);
                advance(0);
                expect(service.isAuroraLoadingReady()).toBe(true);

                advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS - upFor);
                expect(service.showAuroraLoadingScreen()).toBe(false);
            });
        });
    });
});
