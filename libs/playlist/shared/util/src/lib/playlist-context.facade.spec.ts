import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import {
    PlaylistActions,
    selectActivePlaylistId,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { Subject } from 'rxjs';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import {
    PlaylistContextFacade,
    PlaylistRouteContext,
} from './playlist-context.facade';

const LAST_SECTION_STORAGE_KEY = 'playlist-switcher:last-sections:v2';

function createPlaylist(
    overrides: Partial<PlaylistMeta> & { _id: string }
): PlaylistMeta {
    return {
        title: overrides.title ?? overrides.filename ?? overrides._id,
        count: overrides.count ?? 0,
        importDate:
            overrides.importDate ??
            new Date('2026-04-05T10:00:00.000Z').toISOString(),
        autoRefresh: overrides.autoRefresh ?? false,
        ...overrides,
    } as PlaylistMeta;
}

describe('PlaylistContextFacade', () => {
    let facade: PlaylistContextFacade;
    let routerEvents: Subject<NavigationEnd>;
    let router: {
        url: string;
        events: ReturnType<Subject<NavigationEnd>['asObservable']>;
        navigate: jest.Mock;
    };
    let dispatch: jest.Mock;
    let playlistsSignal: ReturnType<typeof signal<PlaylistMeta[]>>;
    let loadedSignal: ReturnType<typeof signal<boolean>>;
    let activePlaylistIdSignal: ReturnType<typeof signal<string | null>>;
    let runtimeCapabilities: { supportsXtreamSectionNavigation: boolean };

    const xtreamA = createPlaylist({
        _id: 'xtream-a',
        password: 'secret',
        serverUrl: 'http://127.0.0.1:3211',
        title: 'Xtream A',
        username: 'user-a',
    });
    const xtreamB = createPlaylist({
        _id: 'xtream-b',
        password: 'secret',
        serverUrl: 'http://127.0.0.1:3211',
        title: 'Xtream B',
        username: 'user-b',
    });
    const stalkerA = createPlaylist({
        _id: 'stalker-a',
        macAddress: '00:1A:79:00:00:01',
        portalUrl: 'http://127.0.0.1:3210/portal.php',
        title: 'Stalker A',
    });
    const stalkerB = createPlaylist({
        _id: 'stalker-b',
        macAddress: '00:1A:79:00:00:02',
        portalUrl: 'http://127.0.0.1:3210/portal.php',
        title: 'Stalker B',
    });
    const m3uA = createPlaylist({
        _id: 'm3u-a',
        title: 'M3U A',
        url: 'http://example.test/a.m3u',
    });
    const m3uB = createPlaylist({
        _id: 'm3u-b',
        title: 'M3U B',
        url: 'http://example.test/b.m3u',
    });

    function instantiateFacade(): PlaylistContextFacade {
        facade = TestBed.inject(PlaylistContextFacade);
        dispatch.mockClear();
        router.navigate.mockClear();
        return facade;
    }

    beforeEach(() => {
        localStorage.clear();

        routerEvents = new Subject<NavigationEnd>();
        router = {
            url: '/workspace/xtreams/xtream-a/live',
            events: routerEvents.asObservable(),
            navigate: jest.fn().mockResolvedValue(true),
        };
        dispatch = jest.fn((action: unknown) => action);
        playlistsSignal = signal([
            xtreamA,
            xtreamB,
            stalkerA,
            stalkerB,
            m3uA,
            m3uB,
        ]);
        loadedSignal = signal(true);
        activePlaylistIdSignal = signal<string | null>(xtreamA._id);
        runtimeCapabilities = { supportsXtreamSectionNavigation: true };

        TestBed.configureTestingModule({
            providers: [
                PlaylistContextFacade,
                {
                    provide: Router,
                    useValue: router,
                },
                {
                    provide: Store,
                    useValue: {
                        dispatch,
                        selectSignal: jest.fn((selector: unknown) => {
                            if (selector === selectAllPlaylistsMeta) {
                                return playlistsSignal;
                            }
                            if (selector === selectPlaylistsLoadingFlag) {
                                return loadedSignal;
                            }
                            if (selector === selectActivePlaylistId) {
                                return activePlaylistIdSignal;
                            }

                            throw new Error(
                                `Unexpected selector: ${String(selector)}`
                            );
                        }),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtimeCapabilities,
                },
            ],
        });
    });

    afterEach(() => {
        localStorage.clear();
        routerEvents.complete();
        jest.restoreAllMocks();
    });

    it('preserves same-provider Xtream sections when switching through selectPlaylist', () => {
        router.url = '/workspace/xtreams/xtream-a/live';
        const service = instantiateFacade();

        service.selectPlaylist(xtreamB);

        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.setActivePlaylist({ playlistId: xtreamB._id })
        );
        expect(router.navigate).toHaveBeenCalledWith([
            'workspace',
            'xtreams',
            xtreamB._id,
            'live',
        ]);
    });

    it('preserves same-provider Stalker sections when resolving target commands', () => {
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('stalker', stalkerB._id, {
                inWorkspace: true,
                provider: 'stalker',
                playlistId: stalkerA._id,
                section: 'downloads',
            })
        ).toEqual(['workspace', 'stalker', stalkerB._id, 'downloads']);
    });

    it('preserves same-provider M3U sections when resolving target commands', () => {
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('playlists', m3uB._id, {
                inWorkspace: true,
                provider: 'playlists',
                playlistId: m3uA._id,
                section: 'groups',
            })
        ).toEqual(['workspace', 'playlists', m3uB._id, 'groups']);
    });

    it('maps Stalker ITV routes to Xtream live routes', () => {
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('xtreams', xtreamA._id, {
                inWorkspace: true,
                provider: 'stalker',
                playlistId: stalkerA._id,
                section: 'itv',
            })
        ).toEqual(['workspace', 'xtreams', xtreamA._id, 'live']);
    });

    it('maps Xtream live routes to Stalker ITV routes', () => {
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('stalker', stalkerA._id, {
                inWorkspace: true,
                provider: 'xtreams',
                playlistId: xtreamA._id,
                section: 'live',
            })
        ).toEqual(['workspace', 'stalker', stalkerA._id, 'itv']);
    });

    // R3 (C215 a): « Recently added » left the app; a section remembered
    // from before never leads back to it.
    it('drops a remembered « recently-added » section for the account default', () => {
        localStorage.setItem(
            LAST_SECTION_STORAGE_KEY,
            JSON.stringify({
                playlists: {
                    [xtreamA._id]: {
                        provider: 'xtreams',
                        section: 'recently-added',
                        updatedAt: 1,
                    },
                },
                providers: { xtreams: 'recently-added' },
            })
        );
        // Start outside the Xtream account, so the facade does not overwrite
        // the remembered section with the current route.
        router.url = '/workspace/playlists/m3u-a/all';
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('xtreams', xtreamA._id, {
                inWorkspace: true,
                provider: 'playlists',
                playlistId: m3uA._id,
                section: null,
            })
        ).toEqual(['workspace', 'xtreams', xtreamA._id, 'vod']);
    });

    it('preserves recent and favorites sections across provider changes when both providers support them', () => {
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('xtreams', xtreamA._id, {
                inWorkspace: true,
                provider: 'playlists',
                playlistId: m3uA._id,
                section: 'recent',
            })
        ).toEqual(['workspace', 'xtreams', xtreamA._id, 'recent']);
        expect(
            service.resolveTargetCommands('stalker', stalkerA._id, {
                inWorkspace: true,
                provider: 'playlists',
                playlistId: m3uA._id,
                section: 'favorites',
            })
        ).toEqual(['workspace', 'stalker', stalkerA._id, 'favorites']);
    });

    it('falls back to M3U all when the current section has no M3U equivalent', () => {
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('playlists', m3uA._id, {
                inWorkspace: true,
                provider: 'xtreams',
                playlistId: xtreamA._id,
                section: 'live',
            })
        ).toEqual(['workspace', 'playlists', m3uA._id, 'all']);
    });

    it('does not let stale M3U memory override the fallback to all for portal-only sections', () => {
        localStorage.setItem(
            LAST_SECTION_STORAGE_KEY,
            JSON.stringify({
                providers: {
                    playlists: 'recent',
                },
                playlists: {
                    [m3uA._id]: {
                        provider: 'playlists',
                        section: 'recent',
                        updatedAt: 1,
                    },
                },
            })
        );
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('playlists', m3uA._id, {
                inWorkspace: true,
                provider: 'xtreams',
                playlistId: xtreamA._id,
                section: 'live',
            })
        ).toEqual(['workspace', 'playlists', m3uA._id, 'all']);
    });

    it('uses playlist-specific section memory when the current route has no section', () => {
        localStorage.setItem(
            LAST_SECTION_STORAGE_KEY,
            JSON.stringify({
                providers: {},
                playlists: {
                    [xtreamB._id]: {
                        provider: 'xtreams',
                        section: 'series',
                        updatedAt: 1,
                    },
                },
            })
        );
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('xtreams', xtreamB._id, {
                inWorkspace: true,
                provider: 'xtreams',
                playlistId: xtreamA._id,
                section: null,
            })
        ).toEqual(['workspace', 'xtreams', xtreamB._id, 'series']);
    });

    it('uses provider-level section memory when no route section or playlist memory exists', () => {
        localStorage.setItem(
            LAST_SECTION_STORAGE_KEY,
            JSON.stringify({
                providers: {
                    stalker: 'search',
                },
                playlists: {},
            })
        );
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('stalker', stalkerB._id, {
                inWorkspace: true,
                provider: 'xtreams',
                playlistId: xtreamA._id,
                section: null,
            })
        ).toEqual(['workspace', 'stalker', stalkerB._id, 'search']);
    });

    it('omits Xtream sections when runtime section navigation is unsupported', () => {
        runtimeCapabilities.supportsXtreamSectionNavigation = false;
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('xtreams', xtreamB._id, {
                inWorkspace: true,
                provider: 'xtreams',
                playlistId: xtreamA._id,
                section: 'live',
            })
        ).toEqual(['workspace', 'xtreams', xtreamB._id]);
    });

    it('returns null when switching from the workspace root before a provider route is selected', () => {
        const service = instantiateFacade();

        expect(
            service.resolveTargetCommands('playlists', m3uA._id, {
                inWorkspace: true,
                provider: null,
                playlistId: null,
                section: null,
            })
        ).toBeNull();
    });

    it('syncs section memory from router navigation events', () => {
        router.url = '/workspace/playlists/m3u-a/favorites';
        const service = instantiateFacade();

        router.url = '/workspace/xtreams/xtream-a/series';
        routerEvents.next(
            new NavigationEnd(
                1,
                '/workspace/xtreams/xtream-a/series',
                '/workspace/xtreams/xtream-a/series'
            )
        );

        expect(service.routeContext()).toEqual<PlaylistRouteContext>({
            inWorkspace: true,
            provider: 'xtreams',
            playlistId: xtreamA._id,
            section: 'series',
        });
        expect(
            JSON.parse(localStorage.getItem(LAST_SECTION_STORAGE_KEY) ?? '{}')
        ).toEqual({
            playlists: {
                [m3uA._id]: {
                    provider: 'playlists',
                    section: 'favorites',
                    updatedAt: expect.any(Number),
                },
                [xtreamA._id]: {
                    provider: 'xtreams',
                    section: 'series',
                    updatedAt: expect.any(Number),
                },
            },
            providers: {
                playlists: 'favorites',
                xtreams: 'series',
            },
        });
    });

    describe('a source being deleted (3B-SUPPR-COMPTE-BLOQUE)', () => {
        const LAST_ACTIVE_KEY = 'playlist-switcher:last-active-playlist-id';
        const activity = () => TestBed.inject(SourceActivityService);

        it('stops being the active source at once, and comes back by itself when it stays', () => {
            router.url = '/workspace/dashboard';
            const service = instantiateFacade();
            TestBed.tick();
            expect(service.activePlaylist()?._id).toBe(xtreamA._id);
            expect(localStorage.getItem(LAST_ACTIVE_KEY)).toBe(xtreamA._id);

            activity().setLeaving(xtreamA._id, true);
            TestBed.tick();

            // The bar drops its Films, Series and Live: no active source.
            expect(service.resolvedPlaylistId()).toBeNull();
            expect(service.activePlaylist()).toBeNull();
            expect(service.activeProvider()).toBeNull();
            service.activatePlaylist(xtreamA._id);
            expect(dispatch).not.toHaveBeenCalled();
            // Quitting within the Undo window keeps it remembered.
            expect(localStorage.getItem(LAST_ACTIVE_KEY)).toBe(xtreamA._id);

            // Undo, Stop or a failed delete.
            activity().setLeaving(xtreamA._id, false);
            TestBed.tick();
            expect(service.activePlaylist()?._id).toBe(xtreamA._id);
            expect(localStorage.getItem(LAST_ACTIVE_KEY)).toBe(xtreamA._id);
        });

        it('is not made active by its own route, and is forgotten once gone', () => {
            router.url = '/workspace/dashboard';
            activePlaylistIdSignal.set(xtreamB._id);
            const service = instantiateFacade();
            TestBed.tick();
            activity().setLeaving(xtreamA._id, true);

            service.syncFromUrl('/workspace/xtreams/xtream-a/vod');

            expect(dispatch).not.toHaveBeenCalled();
            expect(service.resolvedPlaylistId()).toBeNull();
            expect(service.activePlaylist()).toBeNull();

            // Deleted: it leaves the store, which forgets it as the active one.
            localStorage.setItem(LAST_ACTIVE_KEY, xtreamA._id);
            playlistsSignal.set([xtreamB, stalkerA, m3uA]);
            activePlaylistIdSignal.set(null);
            activity().setLeaving(xtreamA._id, false);
            TestBed.tick();
            expect(localStorage.getItem(LAST_ACTIVE_KEY)).toBeNull();
            expect(dispatch).not.toHaveBeenCalled();
        });
    });

    // 3R-SERVEUR-WEB-MENU-INCOMPLET + 3R-SERVEUR-WEB-RECHERCHE-INCLICABLE
    // (Hugo, 7 Dec 2026 at 16:17: « en haut je n'ai pâs film et serie ni
    // direct » ; « le bouton recherche en haut a droite impossible de cliquer
    // dessus meme sur mobile »): a browser that never chose an account.
    describe('a browser that never chose an account (the phone, the PC by its address)', () => {
        beforeEach(() => {
            router.url = '/workspace/dashboard';
            activePlaylistIdSignal.set(null);
        });

        it('takes the first Xtream account once the accounts are loaded', () => {
            playlistsSignal.set([m3uA, stalkerA, xtreamB, xtreamA]);
            loadedSignal.set(false);
            instantiateFacade();
            TestBed.tick();
            expect(dispatch).not.toHaveBeenCalled();

            loadedSignal.set(true);
            TestBed.tick();

            expect(dispatch).toHaveBeenCalledTimes(1);
            expect(dispatch).toHaveBeenCalledWith(
                PlaylistActions.setActivePlaylist({ playlistId: xtreamB._id })
            );
        });

        it('takes the first account when none is Xtream', () => {
            playlistsSignal.set([m3uB, stalkerA, m3uA]);
            instantiateFacade();
            TestBed.tick();

            expect(dispatch).toHaveBeenCalledWith(
                PlaylistActions.setActivePlaylist({ playlistId: m3uB._id })
            );
        });

        it('keeps the account it remembers', () => {
            localStorage.setItem(
                'playlist-switcher:last-active-playlist-id',
                stalkerA._id
            );
            instantiateFacade();
            TestBed.tick();

            expect(dispatch).toHaveBeenCalledTimes(1);
            expect(dispatch).toHaveBeenCalledWith(
                PlaylistActions.setActivePlaylist({ playlistId: stalkerA._id })
            );
        });

        it('waits for a first account, then takes it', () => {
            playlistsSignal.set([]);
            instantiateFacade();
            TestBed.tick();
            expect(dispatch).not.toHaveBeenCalled();

            playlistsSignal.set([xtreamA]);
            TestBed.tick();

            expect(dispatch).toHaveBeenCalledWith(
                PlaylistActions.setActivePlaylist({ playlistId: xtreamA._id })
            );
        });
    });
});
