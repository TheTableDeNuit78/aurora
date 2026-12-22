import { buildPortalRailLinks } from './portal-rail-links';

describe('buildPortalRailLinks', () => {
    it('builds Xtream links with scoped tooltip labels when downloads are supported', () => {
        const links = buildPortalRailLinks({
            provider: 'xtreams',
            playlistId: 'xtream-1',
            supportsDownloads: true,
            workspace: false,
        });

        expect(links.primary.map((link) => link.section)).toEqual([
            'vod',
            'live',
            'series',
        ]);
        expect(links.secondary.map((link) => link.section)).toEqual([
            'downloads',
        ]);

        expect(links.primary[0]?.tooltip).toBe('Movies (this playlist)');
        expect(links.secondary[0]?.tooltip).toBe('Downloads (this playlist)');
    });

    // Hugo, 29 Nov 2026 at 20:42 (C215 a): « je veux complètement qu'ils
    // disparaissent. Je veux pas qu'on retombe par pur hasard dessus ».
    it.each(['xtreams', 'stalker', 'playlists'] as const)(
        'offers no door to « Récemment ajoutés » or the account search (%s)',
        (provider) => {
            for (const supportsDownloads of [false, true]) {
                const { primary, secondary } = buildPortalRailLinks({
                    provider,
                    playlistId: 'p-1',
                    supportsDownloads,
                    workspace: true,
                });
                const sections = [...primary, ...secondary].map(
                    (link) => link.section
                );
                expect(sections).not.toContain('recently-added');
                expect(sections).not.toContain('search');
                // R3: the Xtream « Library » section left with them.
                expect(sections).not.toContain('library');
            }
        }
    );

    it('builds workspace Xtream content links on web without downloads', () => {
        const links = buildPortalRailLinks({
            provider: 'xtreams',
            playlistId: 'xtream-web',
            supportsDownloads: false,
            workspace: true,
        });

        expect(links.primary.map((link) => link.section)).toEqual([
            'vod',
            'live',
            'series',
        ]);
        expect(links.secondary).toEqual([]);
    });

    it('builds workspace Stalker links with scoped tooltip labels on web', () => {
        const links = buildPortalRailLinks({
            provider: 'stalker',
            playlistId: 'portal-1',
            supportsDownloads: false,
            workspace: true,
        });

        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): no Radio link.
        expect(links.primary.map((link) => link.section)).toEqual([
            'vod',
            'itv',
            'series',
        ]);
        expect(links.secondary).toEqual([]);

        expect(links.primary[1]?.tooltip).toBe('Live TV (this playlist)');
        expect(links.primary[2]?.tooltip).toBe('Series (this playlist)');
    });

    it('builds M3U playlist links with scoped tooltip labels', () => {
        const links = buildPortalRailLinks({
            provider: 'playlists',
            playlistId: 'm3u-1',
            supportsDownloads: true,
            workspace: true,
        });

        expect(links.primary).toEqual([
            {
                icon: 'tv',
                tooltip: 'All channels (this playlist)',
                path: ['/workspace', 'playlists', 'm3u-1', 'all'],
                exact: true,
                section: 'all',
            },
            {
                icon: 'folder',
                tooltip: 'Groups (this playlist)',
                path: ['/workspace', 'playlists', 'm3u-1', 'groups'],
                exact: true,
                section: 'groups',
            },
        ]);
        expect(links.secondary).toEqual([]);
    });
});
