import {
    buildWorkspaceBarTabs,
    buildWorkspaceMoreTabs,
    resolveActiveBarTab,
    WorkspaceBarActiveState,
    WorkspaceBarTabsInput,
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
            'ACCOUNTS',
        ]);
    });

    // 4-20 (idea 4; Hugo, 9 Dec 2026 at 20:29: « Numéro 4. Je le veux. »).
    describe('in the order chosen in Settings (4-20)', () => {
        const order = [
            'history',
            'live',
            'favorites',
            'home',
            'downloads',
            'series',
            'movies',
        ] as const;

        it('ranges every screen, « Comptes » always last', () => {
            const tabs = buildWorkspaceBarTabs({
                showDashboard: true,
                context: { provider: 'xtreams', playlistId: 'acc-1' },
                supportsDownloads: true,
                order,
                translate,
            });
            expect(tabs.map((tab) => tab.key)).toEqual([
                'history',
                'live',
                'favorites',
                'home',
                'downloads',
                'series',
                'movies',
                'accounts',
            ]);
        });

        it('skips the screens a bar lacks, the others in their order', () => {
            // An M3U playlist (no films, no series), no dashboard, no
            // downloads (the browser).
            const tabs = buildWorkspaceBarTabs({
                showDashboard: false,
                context: { provider: 'playlists', playlistId: 'm' },
                supportsDownloads: false,
                order,
                translate,
            });
            expect(tabs.map((tab) => tab.key)).toEqual([
                'history',
                'live',
                'favorites',
                'accounts',
            ]);
            // Without an account: the same places (greyed screens included).
            expect(
                buildWorkspaceBarTabs({
                    showDashboard: true,
                    context: null,
                    supportsDownloads: true,
                    noAccount: true,
                    order,
                    translate,
                }).map((tab) => tab.key)
            ).toEqual(['live', 'home', 'downloads', 'series', 'movies']);
        });

        it('reads a broken order as the nearest whole one', () => {
            const tabs = buildWorkspaceBarTabs({
                showDashboard: true,
                context: { provider: 'xtreams', playlistId: 'acc-1' },
                supportsDownloads: true,
                order: ['live', 'live', 'accounts'] as never,
                translate,
            });
            expect(tabs.map((tab) => tab.key)).toEqual([
                'home',
                'movies',
                'series',
                'live',
                'favorites',
                'downloads',
                'history',
                'accounts',
            ]);
        });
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
    // page is gone; C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement
    // la supprimer »): so are the recordings. No tab leads to either — for any
    // provider, nor in the browser — and none carries a view or a filter.
    it('has no « Bibliothèque » nor « Enregistrements » tab, nor any tab to a view of them', () => {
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
                const labels = tabs.map((tab) => tab.label);
                expect(labels).not.toContain('LIBRARY');
                expect(labels).not.toContain('RECORDINGS');
                expect(
                    tabs.filter((tab) => tab.queryParams !== undefined)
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
            'accounts',
        ]);
    });

    // 3B-BIENVENUE-MAQUETTE (16): no account yet — Accueil, Films, Séries
    // and Direct greyed, Downloads alone leads somewhere, the rest hidden.
    it('greys what an account brings and keeps Downloads alone, with no account', () => {
        const tabs = buildWorkspaceBarTabs({
            showDashboard: true,
            context: null,
            supportsDownloads: true,
            noAccount: true,
            translate: (k) => k,
        });

        expect(tabs.map((tab) => tab.key)).toEqual([
            'home',
            'movies',
            'series',
            'live',
            'downloads',
        ]);
        expect(
            tabs.filter((tab) => tab.disabled === true).map((tab) => tab.key)
        ).toEqual(['home', 'movies', 'series', 'live']);
        expect(tabs.find((tab) => tab.key === 'movies')?.label).toBe(
            'WORKSPACE.SHELL.BAR.MOVIES'
        );

        const browser = buildWorkspaceBarTabs({
            showDashboard: true,
            context: null,
            supportsDownloads: false,
            noAccount: true,
            translate: (k) => k,
        });
        expect(browser.map((tab) => tab.key)).toEqual([
            'home',
            'movies',
            'series',
            'live',
        ]);
    });

    // (17) The guard: `noAccount` false or absent changes nothing.
    it.each([
        { showDashboard: true, context: null },
        {
            showDashboard: true,
            context: { provider: 'xtreams' as const, playlistId: 'acc-1' },
        },
        { showDashboard: false, context: null },
    ])('draws the usual bar when noAccount is false or absent (%o)', (base) => {
        const absent = buildWorkspaceBarTabs({
            ...base,
            supportsDownloads: true,
            translate,
        });
        const off = buildWorkspaceBarTabs({
            ...base,
            supportsDownloads: true,
            noAccount: false,
            translate,
        });
        expect(off).toEqual(absent);
        expect(absent.some((tab) => tab.disabled !== undefined)).toBe(false);
        expect(absent.map((tab) => tab.key)).toContain('accounts');
    });
});

// 3B-COMPTES-VISIBLE (Hugo, 3 Dec 2026 at 11:47: « La barre du haut :
// "Comptes" toujours visible, "Playlists M3U" passe sous "⋯" »).
describe('« Comptes » ends the bar, « Playlists M3U » lives under « ⋯ »', () => {
    const avecCompte: WorkspaceBarTabsInput = {
        showDashboard: true,
        context: { provider: 'xtreams', playlistId: 'acc-1' },
        supportsDownloads: true,
        translate,
    };
    const sansCompte: WorkspaceBarTabsInput = {
        showDashboard: true,
        context: null,
        supportsDownloads: true,
        noAccount: true,
        translate,
    };

    it('drops « Playlists M3U » from the bar and ends it with « Comptes »', () => {
        expect(
            buildWorkspaceBarTabs(avecCompte).map((t) => t.key)
        ).not.toContain('m3u');
        expect(
            buildWorkspaceBarTabs(avecCompte)
                .map((t) => t.key)
                .slice(-1)
        ).toEqual(['accounts']);
    });

    it('does so for every provider, without a context, with or without downloads', () => {
        for (const context of [
            { provider: 'xtreams', playlistId: 'p' },
            { provider: 'stalker', playlistId: 'p' },
            { provider: 'playlists', playlistId: 'p' },
            null,
        ] as const) {
            for (const supportsDownloads of [true, false]) {
                const keys = buildWorkspaceBarTabs({
                    ...avecCompte,
                    context,
                    supportsDownloads,
                }).map((t) => t.key);
                expect(keys).not.toContain('m3u');
                expect(keys.slice(-1)).toEqual(['accounts']);
                expect(keys.filter((key) => key === 'accounts')).toHaveLength(
                    1
                );
            }
        }
    });

    it('leaves the bar without an account as it was', () => {
        expect(buildWorkspaceBarTabs(sansCompte).map((t) => t.key)).toEqual([
            'home',
            'movies',
            'series',
            'live',
            'downloads',
        ]);
    });

    it('gives « ⋯ » its « Playlists M3U » entry, to the Sources page as the tab did', () => {
        for (const input of [
            avecCompte,
            { ...avecCompte, noAccount: false },
            { ...avecCompte, context: null },
        ]) {
            expect(buildWorkspaceMoreTabs(input)).toEqual([
                {
                    key: 'm3u',
                    label: 'M3U',
                    icon: 'playlist_play',
                    path: ['/workspace/sources'],
                    moreOnly: true,
                },
            ]);
        }
        expect(
            buildWorkspaceMoreTabs({
                ...avecCompte,
                translate: (key) => key,
            }).map((t) => t.label)
        ).toEqual(['WORKSPACE.SHELL.BAR.M3U']);
    });

    it('gives « ⋯ » no « Playlists M3U » entry before an account', () => {
        expect(buildWorkspaceMoreTabs(sansCompte)).toEqual([]);
        expect(
            buildWorkspaceBarTabs(avecCompte).some((t) => t.moreOnly === true)
        ).toBe(false);
    });
});

describe('resolveActiveBarTab', () => {
    const base: WorkspaceBarActiveState = {
        kind: 'portal',
        section: null,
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
        [{ section: 'downloads' }, 'downloads'],
        [{ kind: 'sources' }, 'accounts'],
        [{ kind: 'sources', sourcesType: 'm3u' }, 'm3u'],
        [{ kind: 'settings' }, null],
        [{ kind: 'unknown' }, null],
    ] as const)('%j → %s', (state, expected) => {
        expect(resolveActiveBarTab({ ...base, ...state })).toBe(expected);
    });
});
