import {
    buildWorkspaceBarTabs,
    resolveActiveBarTab,
    WorkspaceBarActiveState,
} from './workspace-bar-tabs';

const translate = (key: string) => key.replace('WORKSPACE.SHELL.BAR.', '');

describe('buildWorkspaceBarTabs', () => {
    // No « Guide TV »: it has no screen of its own, the guide lives in « Direct »
    // (Hugo, 18 Nov 2026 at 02:28 and 02:34: « sup guide tv en haut car il n'y
    // a pas d'ecrna dedie a lui »).
    it('writes the old Aurora bar in its order, without « Guide TV »', () => {
        const tabs = buildWorkspaceBarTabs({
            showDashboard: true,
            context: { provider: 'xtreams', playlistId: 'acc-1' },
            supportsDownloads: true,
            translate,
        });

        expect(tabs.map((tab) => tab.label)).toEqual([
            'HOME',
            'MOVIES',
            'SERIES',
            'LIVE',
            'FAVORITES',
            'DOWNLOADS',
            'HISTORY',
            'RECORDINGS',
            'M3U',
            'ACCOUNTS',
        ]);
    });

    it('opens the IPTVnator page that does each job', () => {
        const tabs = buildWorkspaceBarTabs({
            showDashboard: true,
            context: { provider: 'xtreams', playlistId: 'acc-1' },
            supportsDownloads: true,
            translate,
        });
        const where = Object.fromEntries(
            tabs.map((tab) => [
                tab.key,
                [tab.path.join('/'), tab.queryParams?.['filter'] ?? ''],
            ])
        );

        expect(where).toEqual({
            home: ['/workspace/dashboard', ''],
            movies: ['/workspace/xtreams/acc-1/vod', ''],
            series: ['/workspace/xtreams/acc-1/series', ''],
            live: ['/workspace/xtreams/acc-1/live', ''],
            favorites: ['/workspace/global-favorites', ''],
            downloads: ['/workspace/downloads', ''],
            history: ['/workspace/global-recent', ''],
            recordings: ['/workspace/downloads', 'recording'],
            m3u: ['/workspace/sources', ''],
            accounts: ['/workspace/sources', ''],
        });
    });

    it('plays live channels where each provider does, with no guide tab for any', () => {
        const stalker = buildWorkspaceBarTabs({
            showDashboard: true,
            context: { provider: 'stalker', playlistId: 'p' },
            supportsDownloads: true,
            translate,
        });
        expect(stalker.find((tab) => tab.key === 'live')?.path).toEqual([
            '/workspace',
            'stalker',
            'p',
            'itv',
        ]);

        const m3u = buildWorkspaceBarTabs({
            showDashboard: true,
            context: { provider: 'playlists', playlistId: 'm' },
            supportsDownloads: true,
            translate,
        });
        for (const provider of ['xtreams', 'stalker', 'playlists'] as const) {
            const labels = buildWorkspaceBarTabs({
                showDashboard: true,
                context: { provider, playlistId: 'p' },
                supportsDownloads: true,
                translate,
            }).map((tab) => tab.label);
            expect(labels).not.toContain('GUIDE');
        }
        expect(m3u.map((tab) => tab.key)).not.toContain('movies');
        expect(m3u.map((tab) => tab.key)).not.toContain('series');
        expect(m3u.find((tab) => tab.key === 'live')?.path).toEqual([
            '/workspace',
            'playlists',
            'm',
            'all',
        ]);
    });

    // R3c (C215 a; Hugo, 29 Nov 2026 at 20:41 and 20:48): the Bibliothèque
    // page is gone, and no tab leads to it — for any provider, nor in the
    // browser.
    it('has no « Bibliothèque » tab, nor any tab to the gone library view', () => {
        for (const context of [
            { provider: 'xtreams', playlistId: 'p' },
            { provider: 'stalker', playlistId: 'p' },
            { provider: 'playlists', playlistId: 'p' },
            null,
        ] as const) {
            for (const supportsDownloads of [true, false]) {
                const tabs = buildWorkspaceBarTabs({
                    showDashboard: true,
                    context,
                    supportsDownloads,
                    translate,
                });
                expect(tabs.map((tab) => tab.label)).not.toContain('LIBRARY');
                expect(
                    tabs.filter(
                        (tab) => tab.queryParams?.['view'] !== undefined
                    )
                ).toEqual([]);
            }
        }
    });

    it('keeps the account screens out without an account, and downloads out of the browser', () => {
        const tabs = buildWorkspaceBarTabs({
            showDashboard: false,
            context: null,
            supportsDownloads: false,
            translate,
        });

        expect(tabs.map((tab) => tab.key)).toEqual([
            'favorites',
            'history',
            'm3u',
            'accounts',
        ]);
    });
});

describe('resolveActiveBarTab', () => {
    const base: WorkspaceBarActiveState = {
        kind: 'portal',
        section: null,
        downloadsFilter: null,
        sourcesType: 'all',
    };

    it.each([
        [{ kind: 'dashboard' }, 'home'],
        [{ section: 'vod' }, 'movies'],
        [{ section: 'series' }, 'series'],
        [{ section: 'live' }, 'live'],
        [{ section: 'itv' }, 'live'],
        [{ section: 'all' }, 'live'],
        [{ kind: 'global-favorites' }, 'favorites'],
        [{ kind: 'global-recent' }, 'history'],
        [{ kind: 'downloads' }, 'downloads'],
        [{ kind: 'downloads', downloadsFilter: 'in-progress' }, 'downloads'],
        // The Films and Séries chips of the downloads page stay under
        // « Téléchargements ».
        [{ kind: 'downloads', downloadsFilter: 'movie' }, 'downloads'],
        [{ kind: 'downloads', downloadsFilter: 'series' }, 'downloads'],
        [{ section: 'downloads', downloadsFilter: 'movie' }, 'downloads'],
        [{ kind: 'downloads', downloadsFilter: 'recording' }, 'recordings'],
        [{ kind: 'sources' }, 'accounts'],
        [{ kind: 'sources', sourcesType: 'm3u' }, 'm3u'],
        [{ kind: 'settings' }, null],
        [{ kind: 'unknown' }, null],
    ] as const)('%j → %s', (state, expected) => {
        expect(resolveActiveBarTab({ ...base, ...state })).toBe(expected);
    });
});
