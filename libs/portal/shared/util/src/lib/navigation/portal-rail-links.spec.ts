import { buildPortalRailLinks } from './portal-rail-links';

describe('buildPortalRailLinks', () => {
    it('builds Xtream links with scoped tooltip labels', () => {
        const links = buildPortalRailLinks({
            provider: 'xtreams',
            playlistId: 'xtream-1',
        });

        expect(links.map((link) => link.section)).toEqual([
            'vod',
            'live',
            'series',
        ]);
        expect(links.map((link) => link.path.join('/'))).toEqual([
            '/workspace/xtreams/xtream-1/vod',
            '/workspace/xtreams/xtream-1/live',
            '/workspace/xtreams/xtream-1/series',
        ]);

        expect(links[0]?.tooltip).toBe('Movies (this playlist)');
    });

    // Hugo, 29 Nov 2026 at 20:42 (C215 a): « je veux complètement qu'ils
    // disparaissent. Je veux pas qu'on retombe par pur hasard dessus ».
    it.each(['xtreams', 'stalker', 'playlists'] as const)(
        'offers no door to « Récemment ajoutés » or the account search (%s)',
        (provider) => {
            const sections = buildPortalRailLinks({
                provider,
                playlistId: 'p-1',
            }).map((link) => link.section);
            expect(sections).not.toContain('recently-added');
            expect(sections).not.toContain('search');
            // R3: the Xtream « Library » section left with them.
            expect(sections).not.toContain('library');
            // A tab of the bar itself, never listed a second time.
            expect(sections).not.toContain('downloads');
        }
    );

    it('builds Stalker links with scoped tooltip labels', () => {
        const links = buildPortalRailLinks({
            provider: 'stalker',
            playlistId: 'portal-1',
        });

        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): no Radio link.
        expect(links.map((link) => link.section)).toEqual([
            'vod',
            'itv',
            'series',
        ]);
        expect(links[1]?.path.join('/')).toBe(
            '/workspace/stalker/portal-1/itv'
        );

        expect(links[1]?.tooltip).toBe('Live TV (this playlist)');
        expect(links[2]?.tooltip).toBe('Series (this playlist)');
    });

    it('builds M3U playlist links with scoped tooltip labels', () => {
        const links = buildPortalRailLinks({
            provider: 'playlists',
            playlistId: 'm3u-1',
        });

        expect(links).toEqual([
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
    });
});
