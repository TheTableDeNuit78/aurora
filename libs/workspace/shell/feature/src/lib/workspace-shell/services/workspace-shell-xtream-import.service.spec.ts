import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActionsSubject } from '@ngrx/store';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import type { Playlist } from '@iptvnator/shared/interfaces';
import {
    AURORA_LOADING_SCREEN_DELAY_MS,
    AURORA_LOADING_SCREEN_MIN_VISIBLE_MS,
    AURORA_LOADING_SCREEN_READY_PAUSE_MS,
} from './helpers/aurora-loading-screen';
import { XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS } from './helpers/workspace-shell-constants';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';

describe('WorkspaceShellXtreamImportService', () => {
    it('re-words the import overlay after a runtime language switch', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellXtreamImportService,
                {
                    provide: XtreamStore,
                    useValue: {
                        getImportCount: signal(0),
                        itemsToImport: signal(0),
                        activeImportContentType: signal(null),
                        activeImportCurrentCount: signal(0),
                        activeImportTotalCount: signal(0),
                        currentImportPhase: signal(null),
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
            WORKSPACE: { SHELL: { XTREAM_IMPORT_TITLE: 'Importing' } },
        });
        translate.setTranslation('ru', {
            WORKSPACE: { SHELL: { XTREAM_IMPORT_TITLE: 'Импорт' } },
        });
        translate.use('en');
        // The shell provides this service, so it outlives the Settings
        // visit where the language is switched.
        const service = TestBed.inject(WorkspaceShellXtreamImportService);

        expect(service.xtreamImportTitleLabel()).toBe('Importing');

        translate.use('ru');

        expect(service.xtreamImportTitleLabel()).toBe('Импорт');
    });

    describe('import overlay visibility', () => {
        const activeImportSessionId = signal<string | null>(null);
        const isImporting = signal(false);
        const refreshPreparation = signal<{ playlistId: string } | null>(null);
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
        let actions: ActionsSubject;
        let service: WorkspaceShellXtreamImportService;

        beforeEach(() => {
            jest.useFakeTimers();
            activeImportSessionId.set(null);
            isImporting.set(false);
            refreshPreparation.set(null);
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
                            isImporting,
                            contentLoadStateByType,
                            contentInitBlockReason: signal(null),
                        },
                    },
                    {
                        provide: PlaylistRefreshActionService,
                        useValue: { refreshPreparation },
                    },
                    { provide: RuntimeCapabilitiesService, useValue: {} },
                    {
                        provide: WorkspaceShellRouteStateService,
                        useValue: {
                            currentRoute: signal({ kind: 'xtreams' }),
                            currentContext: signal({
                                provider: 'xtreams',
                                playlistId: 'portal-1',
                            }),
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

        it('never shows the overlay for a saved-catalog load that finishes quickly', () => {
            // A warm open: the session starts and only reads SQLite
            // ('loading-cached' leaves isImporting false).
            activeImportSessionId.set('session-1');
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS - 1);
            expect(service.showXtreamImportOverlay()).toBe(false);

            activeImportSessionId.set(null);
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(false);
        });

        it('shows the overlay once a saved-catalog load outlasts the delay', () => {
            activeImportSessionId.set('session-1');
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(true);

            activeImportSessionId.set(null);
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);
        });

        it('restarts the delay for the next load', () => {
            activeImportSessionId.set('session-1');
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            activeImportSessionId.set(null);
            advance(0);

            activeImportSessionId.set('session-2');
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);
        });

        it('shows the loading screen once a remote import outlasts 450 ms', () => {
            activeImportSessionId.set('session-1');
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);

            // A remote phase marks the session as a real import: new
            // content, so Aurora's screen, not IPTVnator's card at once.
            isImporting.set(true);
            advance(AURORA_LOADING_SCREEN_DELAY_MS - 1);
            expect(service.showXtreamImportOverlay()).toBe(false);

            advance(1);
            expect(service.showXtreamImportOverlay()).toBe(true);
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
            // Past the card's delay: provider work never gets the card.
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(false);
            advance(
                AURORA_LOADING_SCREEN_DELAY_MS -
                    XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS -
                    1
            );
            isImporting.set(false);
            activeImportSessionId.set(null);
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);

            advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
            expect(service.showXtreamImportOverlay()).toBe(false);
        });

        it('keeps the screen up 1 400 ms at least, ending on "ready"', () => {
            remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 50);
            // Up for 50 ms only: "ready" holds the rest of the 1 400 ms.
            expect(service.isAuroraLoadingReady()).toBe(true);
            expect(service.showXtreamImportOverlay()).toBe(true);

            advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS - 50 - 1);
            expect(service.showXtreamImportOverlay()).toBe(true);
            advance(1);
            expect(service.showXtreamImportOverlay()).toBe(false);
            expect(service.isAuroraLoadingReady()).toBe(false);
        });

        it('holds "ready" 900 ms after a long load', () => {
            remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 5_000);
            expect(service.isAuroraLoadingReady()).toBe(true);

            advance(AURORA_LOADING_SCREEN_READY_PAUSE_MS - 1);
            expect(service.showXtreamImportOverlay()).toBe(true);
            advance(1);
            expect(service.showXtreamImportOverlay()).toBe(false);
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
            expect(service.showXtreamImportOverlay()).toBe(false);
            activeImportSessionId.set('session-2');
            isImporting.set(true);
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);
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
            expect(service.showXtreamImportOverlay()).toBe(false);
        });

        it('"Continuer sans attendre" hides it until the import ends, on every screen', () => {
            activeImportSessionId.set('session-1');
            isImporting.set(true);
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showAuroraLoadingScreen()).toBe(true);

            service.continueWithoutWaiting();
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);
            // The import goes on; another section, then back: still hidden.
            currentSection.set('series');
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(false);
            currentSection.set('vod');
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(false);

            // Over: the next import gets the screen again.
            isImporting.set(false);
            activeImportSessionId.set(null);
            advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
            remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 50);
            expect(service.showXtreamImportOverlay()).toBe(true);
        });

        it('"Ouvrir Aurora" closes the ready screen at once', () => {
            remoteImport(AURORA_LOADING_SCREEN_DELAY_MS + 50);
            expect(service.isAuroraLoadingReady()).toBe(true);

            service.continueWithoutWaiting();
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);
        });

        it('keeps one screen when a refresh prepares, then imports', () => {
            refreshPreparation.set({ playlistId: 'portal-1' });
            advance(AURORA_LOADING_SCREEN_DELAY_MS);
            expect(service.showAuroraLoadingScreen()).toBe(true);

            refreshPreparation.set(null);
            activeImportSessionId.set('session-1');
            isImporting.set(true);
            advance(AURORA_LOADING_SCREEN_MIN_VISIBLE_MS);
            expect(service.isAuroraLoadingReady()).toBe(false);
            expect(service.showAuroraLoadingScreen()).toBe(true);
        });

        it('keeps the card up when a saved-catalog read turns into an import', () => {
            activeImportSessionId.set('session-1');
            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(true);
            expect(service.showAuroraLoadingScreen()).toBe(false);

            // No blank between the card and the screen.
            isImporting.set(true);
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(true);
            advance(
                AURORA_LOADING_SCREEN_DELAY_MS -
                    XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS
            );
            expect(service.showAuroraLoadingScreen()).toBe(true);
        });

        it('keeps the delay while another playlist prepares a refresh', () => {
            refreshPreparation.set({ playlistId: 'other-playlist' });
            activeImportSessionId.set('session-1');
            advance(0);
            expect(service.showXtreamImportOverlay()).toBe(false);

            advance(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            expect(service.showXtreamImportOverlay()).toBe(true);
        });

        it('shows the loading screen once a refresh of the playlist outlasts 450 ms', () => {
            refreshPreparation.set({ playlistId: 'portal-1' });
            advance(AURORA_LOADING_SCREEN_DELAY_MS - 1);
            expect(service.showXtreamImportOverlay()).toBe(false);
            advance(1);
            expect(service.showAuroraLoadingScreen()).toBe(true);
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
                expect(service.showXtreamImportOverlay()).toBe(false);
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

            it('still covers a page already filled for a refresh', () => {
                contentLoadStateByType.set({
                    live: 'ready',
                    vod: 'ready',
                    series: 'ready',
                });
                refreshPreparation.set({ playlistId: 'portal-1' });
                advance(AURORA_LOADING_SCREEN_DELAY_MS);
                expect(service.showAuroraLoadingScreen()).toBe(true);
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
