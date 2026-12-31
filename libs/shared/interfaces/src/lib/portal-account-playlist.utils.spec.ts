import {
    m3uPlaylistsShown,
    stalkerPortalsShown,
} from './portal-account-playlist.utils';

/** #3309: « Playlists M3U », off by default, never hides a playlist. */
describe('m3uPlaylistsShown', () => {
    const xtream = { serverUrl: 'http://xtream.test', macAddress: undefined };
    const m3u = { serverUrl: undefined, macAddress: undefined };
    const portal = { serverUrl: undefined, macAddress: '00:1A:79:00:00:01' };

    it.each([
        [undefined, [], false],
        [false, [xtream, portal], false],
        [true, [], true],
        [true, [xtream], true],
        [false, [xtream, m3u], true],
        [undefined, [m3u], true],
    ])('setting %s, sources %j: %s', (setting, playlists, shown) => {
        expect(m3uPlaylistsShown(setting, playlists)).toBe(shown);
    });
});

/** C546 D: « Portails Stalker », off by default, never hides a portal. */
describe('stalkerPortalsShown', () => {
    const xtream = { serverUrl: 'http://xtream.test', macAddress: undefined };
    const m3u = { serverUrl: undefined, macAddress: undefined };
    const portal = { serverUrl: undefined, macAddress: '00:1A:79:00:00:01' };

    it('hides Stalker while the setting is off and no portal is there', () => {
        expect(stalkerPortalsShown(false, [])).toBe(false);
        expect(stalkerPortalsShown(undefined, [xtream, m3u])).toBe(false);
    });

    it('shows Stalker once the setting is on', () => {
        expect(stalkerPortalsShown(true, [])).toBe(true);
        expect(stalkerPortalsShown(true, [xtream])).toBe(true);
    });

    it('shows Stalker, setting off, while a portal is there', () => {
        expect(stalkerPortalsShown(false, [xtream, portal])).toBe(true);
        expect(stalkerPortalsShown(undefined, [portal])).toBe(true);
    });

    it('counts a portal as « Remove all » does: by its MAC address', () => {
        // An old portal kept under `url`, no `portalUrl`: still a portal.
        expect(
            stalkerPortalsShown(false, [
                { serverUrl: undefined, macAddress: '00:1A:79:00:00:02' },
            ])
        ).toBe(true);
    });
});
