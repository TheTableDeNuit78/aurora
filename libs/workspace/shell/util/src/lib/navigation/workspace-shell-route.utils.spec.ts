import {
    parseWorkspaceShellRoute,
    usesWorkspaceRouteQuerySearch,
} from './workspace-shell-route.utils';

describe('workspace-shell-route.utils', () => {
    it('parses top-level workspace pages', () => {
        expect(parseWorkspaceShellRoute('/workspace')).toEqual(
            expect.objectContaining({
                kind: 'dashboard',
                context: null,
                contextPanel: 'none',
                searchMode: 'advanced-only',
                usesQuerySearch: false,
            })
        );
        expect(parseWorkspaceShellRoute('/workspace/sources?q=matrix')).toEqual(
            expect.objectContaining({
                kind: 'sources',
                context: null,
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        // No side panel on the settings: their summary and their pills lead
        // to every page (mock-up reglages.html, validated 17 Nov 2026).
        for (const url of [
            '/workspace/settings',
            '/workspace/settings/overview',
            '/workspace/settings/appearance?q=theme',
        ]) {
            expect(parseWorkspaceShellRoute(url)).toEqual(
                expect.objectContaining({
                    kind: 'settings',
                    context: null,
                    contextPanel: 'none',
                    // Settings search filters rows and keeps its term in `q`.
                    searchMode: 'local-filter',
                    usesQuerySearch: true,
                })
            );
        }
        expect(parseWorkspaceShellRoute('/workspace/global-favorites')).toEqual(
            expect.objectContaining({
                kind: 'global-favorites',
            })
        );
        expect(parseWorkspaceShellRoute('/workspace/global-recent')).toEqual(
            expect.objectContaining({
                kind: 'global-recent',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        // R3, C215 a: an old address the router leads elsewhere — no page,
        // no search of its own.
        expect(parseWorkspaceShellRoute('/workspace/search?q=matrix')).toEqual(
            expect.objectContaining({
                kind: 'unknown',
                context: null,
                contextPanel: 'none',
                searchMode: 'none',
            })
        );
        expect(parseWorkspaceShellRoute('/workspace/downloads')).toEqual(
            expect.objectContaining({
                kind: 'downloads',
                section: null,
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
    });

    it('disables collection shell state for focused download details', () => {
        expect(
            parseWorkspaceShellRoute('/workspace/downloads/42?q=x#details')
        ).toEqual(
            expect.objectContaining({
                kind: 'downloads',
                context: null,
                section: null,
                contextPanel: 'none',
                searchMode: 'none',
                usesQuerySearch: false,
            })
        );

        // « Mes fichiers »: the sheet of a film or a series.
        expect(
            parseWorkspaceShellRoute('/workspace/downloads/files/dune')
        ).toEqual(
            expect.objectContaining({
                kind: 'downloads',
                searchMode: 'none',
                usesQuerySearch: false,
            })
        );

        // C125: no recording page is left; its old addresses, which the
        // routes send to Downloads, are no focused detail; nor is the list
        // of « Mes fichiers », nor what follows one of its sheets.
        for (const old of [
            '/workspace/downloads/recording/7',
            '/workspace/downloads/recording',
            '/workspace/downloads/files',
            '/workspace/downloads/files/dune/extra',
        ]) {
            expect(parseWorkspaceShellRoute(old)).toEqual(
                expect.objectContaining({
                    kind: 'downloads',
                    searchMode: 'local-filter',
                    usesQuerySearch: true,
                })
            );
        }

        expect(
            parseWorkspaceShellRoute('/workspace/xtreams/pl-1/downloads/42')
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                context: {
                    provider: 'xtreams',
                    playlistId: 'pl-1',
                },
                section: 'downloads',
                contextPanel: 'none',
                searchMode: 'none',
                usesQuerySearch: false,
            })
        );

        expect(
            parseWorkspaceShellRoute('/workspace/stalker/pl-1/downloads/42')
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                context: {
                    provider: 'stalker',
                    playlistId: 'pl-1',
                },
                section: 'downloads',
                contextPanel: 'none',
                searchMode: 'none',
                usesQuerySearch: false,
            })
        );
    });

    it.each([
        [
            'keeps Xtream query state before a fragment',
            '/workspace/xtreams/pl-1/favorites?scope=all#details',
            true,
        ],
        [
            'keeps Stalker query state before a fragment',
            '/workspace/stalker/pl-1/favorites?scope=all#details',
            true,
        ],
        [
            'ignores query-like text inside a fragment',
            '/workspace/xtreams/pl-1/favorites#details?scope=all',
            false,
        ],
    ])('%s', (_name, url, expectedAllScope) => {
        expect(parseWorkspaceShellRoute(url).isPortalFavoritesAllScope).toBe(
            expectedAllScope
        );
    });

    it('keeps manager shell state outside exact focused download routes', () => {
        expect(parseWorkspaceShellRoute('/workspace/downloads/')).toEqual(
            expect.objectContaining({
                kind: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        expect(
            parseWorkspaceShellRoute('/workspace/downloads/42/extra')
        ).toEqual(
            expect.objectContaining({
                kind: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        expect(
            parseWorkspaceShellRoute('/workspace/xtreams/pl-1/downloads')
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                section: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        expect(
            parseWorkspaceShellRoute(
                '/workspace/xtreams/pl-1/downloads/42/extra'
            )
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                section: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        expect(
            parseWorkspaceShellRoute('/workspace/stalker/pl-1/downloads')
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                section: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        expect(
            parseWorkspaceShellRoute(
                '/workspace/stalker/pl-1/downloads/42/extra'
            )
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                section: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
    });

    // C225 a (Hugo, 30 Nov 2026 at 15:24: « C225A. »): the loupe opens a
    // downloaded series in its account's Downloads; that page has no side
    // column, as the bar's — one Downloads page, whatever the way in.
    it.each([
        '/workspace/downloads',
        '/workspace/xtreams/pl-1/downloads',
        '/workspace/xtreams/pl-1/downloads?serie=42',
        '/workspace/stalker/pl-1/downloads?view=disk',
    ])('gives %s no side column (C225 a)', (url) => {
        expect(parseWorkspaceShellRoute(url).contextPanel).toBe('none');
    });

    it('ignores fragments when identifying download manager routes', () => {
        expect(
            parseWorkspaceShellRoute('/workspace/downloads/#details')
        ).toEqual(
            expect.objectContaining({
                kind: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        expect(
            parseWorkspaceShellRoute(
                '/workspace/xtreams/pl-1/downloads/#details'
            )
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                section: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        expect(
            parseWorkspaceShellRoute(
                '/workspace/stalker/pl-1/downloads/#details'
            )
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                section: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
        expect(
            parseWorkspaceShellRoute(
                '/workspace/downloads/#details?query=ignored'
            )
        ).toEqual(
            expect.objectContaining({
                kind: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
    });

    it('parses Xtream portal routes and detects context-panel/query-search state', () => {
        expect(
            parseWorkspaceShellRoute('/workspace/xtreams/pl-1/vod/42')
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                context: {
                    provider: 'xtreams',
                    playlistId: 'pl-1',
                },
                section: 'vod',
                contextPanel: 'category',
                searchMode: 'local-filter',
                usesQuerySearch: true,
                isPortalFavoritesAllScope: false,
            })
        );

        expect(
            parseWorkspaceShellRoute(
                '/workspace/xtreams/pl-1/favorites?scope=all&q=neo'
            )
        ).toEqual(
            expect.objectContaining({
                section: 'favorites',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
                isPortalFavoritesAllScope: true,
            })
        );

        expect(
            parseWorkspaceShellRoute('/workspace/xtreams/pl-1/downloads')
        ).toEqual(
            expect.objectContaining({
                section: 'downloads',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
    });

    // The old Aurora's sheet is the whole page (Hugo, 17 Nov 2026 at 13:46: «
    // le visuel à 100% »). The categories stay mounted — `contextPanel` keeps
    // its variant so the list keeps its scroll for the way back — and only
    // hide, as the live guide does with `hidesContextPanel`.
    it('hides the categories column on an Xtream movie or series sheet', () => {
        for (const section of ['vod', 'series'] as const) {
            expect(
                parseWorkspaceShellRoute(
                    `/workspace/xtreams/pl-1/${section}/12/345?q=neo`
                )
            ).toEqual(
                expect.objectContaining({
                    kind: 'portal',
                    section,
                    contextPanel: 'category',
                    hidesContextPanel: true,
                    searchMode: 'local-filter',
                    usesQuerySearch: true,
                })
            );
            expect(
                parseWorkspaceShellRoute(
                    `/workspace/xtreams/pl-1/${section}/12`
                )
            ).toEqual(
                expect.objectContaining({
                    contextPanel: 'category',
                    hidesContextPanel: false,
                })
            );
        }

        for (const url of [
            '/workspace/xtreams/pl-1/vod',
            '/workspace/xtreams/pl-1/live/12/345',
            '/workspace/xtreams/pl-1/vod/12/345/extra',
            '/workspace/stalker/pl-1/vod/12/345',
            '/workspace/xtreams/pl-1/downloads/42',
            '/workspace/downloads/42',
            '/workspace/sources',
        ]) {
            expect(parseWorkspaceShellRoute(url).hidesContextPanel).toBe(false);
        }
    });

    it('parses Stalker portal routes and detects context-panel/query-search state', () => {
        expect(parseWorkspaceShellRoute('/workspace/stalker/pl-2/itv')).toEqual(
            expect.objectContaining({
                kind: 'portal',
                context: {
                    provider: 'stalker',
                    playlistId: 'pl-2',
                },
                section: 'itv',
                contextPanel: 'category',
                searchMode: 'remote-search',
                usesQuerySearch: true,
            })
        );

        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): /radio is not a
        // workspace section — no category panel, no search of its own.
        expect(
            parseWorkspaceShellRoute('/workspace/stalker/pl-2/radio')
        ).toEqual(
            expect.objectContaining({
                section: null,
                contextPanel: 'none',
                searchMode: 'none',
                usesQuerySearch: false,
            })
        );

        expect(
            parseWorkspaceShellRoute('/workspace/stalker/pl-2/recent?q=test')
        ).toEqual(
            expect.objectContaining({
                section: 'recent',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
            })
        );
    });

    // R3 (Hugo, 29 Nov 2026 at 20:42, C215 a): the Xtream « Library » left
    // the app with « Recently added » — /library is no workspace section.
    it('does not take an Xtream /library address for a workspace section', () => {
        expect(
            parseWorkspaceShellRoute('/workspace/xtreams/pl-1/library')
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                section: null,
                contextPanel: 'none',
                searchMode: 'none',
                usesQuerySearch: false,
            })
        );
    });

    it('parses M3U portal routes without provider-specific workspace state', () => {
        expect(
            parseWorkspaceShellRoute('/workspace/playlists/pl-3/favorites')
        ).toEqual(
            expect.objectContaining({
                kind: 'portal',
                context: {
                    provider: 'playlists',
                    playlistId: 'pl-3',
                },
                section: 'favorites',
                contextPanel: 'none',
                searchMode: 'local-filter',
                usesQuerySearch: true,
                isPortalFavoritesAllScope: false,
            })
        );
    });

    it('returns unknown for non-workspace URLs', () => {
        expect(parseWorkspaceShellRoute('/xtreams/pl-1/search')).toEqual(
            expect.objectContaining({
                kind: 'unknown',
                context: null,
                section: null,
                searchMode: 'none',
            })
        );
    });

    it('exposes query-search eligibility as a pure helper', () => {
        expect(
            usesWorkspaceRouteQuerySearch(
                { provider: 'xtreams', playlistId: '1' },
                'favorites'
            )
        ).toBe(true);
        expect(
            usesWorkspaceRouteQuerySearch(
                { provider: 'xtreams', playlistId: '1' },
                'vod'
            )
        ).toBe(true);
        expect(
            usesWorkspaceRouteQuerySearch(
                { provider: 'stalker', playlistId: '1' },
                'recent'
            )
        ).toBe(true);
        expect(
            usesWorkspaceRouteQuerySearch(
                { provider: 'playlists', playlistId: '1' },
                'favorites'
            )
        ).toBe(true);
    });
});
