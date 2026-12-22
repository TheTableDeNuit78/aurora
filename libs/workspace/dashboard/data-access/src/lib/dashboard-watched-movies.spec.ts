import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    emptyDashboardPlaybackPositionMaps,
    playbackPositionMapKey,
    type DashboardPlaybackPositionMaps,
} from './dashboard-playback-positions';
import {
    dashboardUnreadPositionPlaylists,
    dashboardWatchedMovieKeys,
} from './dashboard-watched-movies';
import { xtreamFavoriteKey } from './dashboard-xtream-favorite';

// 4-8 (Hugo's choice C121 3, the old Aurora's `.cardSeen`): which home
// posters show « VU », keyed as their stars, and which accounts the second
// read of the positions asks for.
describe('dashboardWatchedMovieKeys (4-8)', () => {
    function maps(
        rows: readonly [string, PlaybackPositionData][]
    ): DashboardPlaybackPositionMaps {
        const loaded = emptyDashboardPlaybackPositionMaps();
        for (const [key, position] of rows) loaded.byContent.set(key, position);
        return loaded;
    }

    function film(
        playlistId: string,
        id: number,
        position: number,
        extra: Partial<PlaybackPositionData> = {}
    ): [string, PlaybackPositionData] {
        return [
            playbackPositionMapKey(playlistId, id, 'vod'),
            {
                contentXtreamId: id,
                contentType: 'vod',
                positionSeconds: position,
                durationSeconds: 100,
                playlistId,
                ...extra,
            } as PlaybackPositionData,
        ];
    }

    it('keys a film watched to its end as its star: account, kind, id', () => {
        expect([
            ...dashboardWatchedMovieKeys([maps([film('xt-1', 501, 95)])]),
        ]).toEqual([
            xtreamFavoriteKey({
                playlist_id: 'xt-1',
                type: 'movie',
                xtream_id: 501,
            }),
        ]);
        expect([
            ...dashboardWatchedMovieKeys([maps([film('xt-1', 501, 95)])]),
        ]).toEqual(['xt-1|movie|501']);
    });

    it('leaves out a film in progress, and keeps one marked watched whatever its position', () => {
        const keys = dashboardWatchedMovieKeys([
            maps([
                film('xt-1', 1, 40),
                film('xt-1', 2, 0, { watched: true }),
                film('xt-1', 3, 89),
                film('xt-1', 4, 90),
            ]),
        ]);
        expect([...keys].sort()).toEqual(['xt-1|movie|2', 'xt-1|movie|4']);
    });

    it('never marks a series « VU » from a watched episode, as Séries never does', () => {
        const episode: [string, PlaybackPositionData] = [
            playbackPositionMapKey('xt-1', 909, 'episode'),
            {
                contentXtreamId: 909,
                contentType: 'episode',
                seriesXtreamId: 900,
                positionSeconds: 100,
                durationSeconds: 100,
                playlistId: 'xt-1',
            } as PlaybackPositionData,
        ];
        expect(dashboardWatchedMovieKeys([maps([episode])]).size).toBe(0);
    });

    it('reads the account from the key by the right, so an account id holding « :: » stays whole', () => {
        expect([
            ...dashboardWatchedMovieKeys([
                maps([film('acc::with::colons', 7, 100)]),
            ]),
        ]).toEqual(['acc::with::colons|movie|7']);
    });

    it('joins both loads: the history’s and the shown accounts’', () => {
        const keys = dashboardWatchedMovieKeys([
            maps([film('xt-1', 1, 100)]),
            maps([film('xt-2', 1, 100)]),
        ]);
        expect([...keys].sort()).toEqual(['xt-1|movie|1', 'xt-2|movie|1']);
    });
});

describe('dashboardUnreadPositionPlaylists (4-8)', () => {
    it('asks only for the shown accounts the history’s load did not read, once each', () => {
        expect(
            dashboardUnreadPositionPlaylists(
                ['xt-2', 'xt-1', 'xt-2', 'xt-3'],
                new Set(['xt-1'])
            )
        ).toEqual(['xt-2', 'xt-3']);
    });

    it('asks for nothing when every shown account was read, or none is shown', () => {
        expect(
            dashboardUnreadPositionPlaylists(
                ['xt-1'],
                new Set(['xt-1', 'xt-9'])
            )
        ).toEqual([]);
        expect(dashboardUnreadPositionPlaylists([], new Set())).toEqual([]);
        expect(dashboardUnreadPositionPlaylists([''], new Set())).toEqual([]);
    });
});
