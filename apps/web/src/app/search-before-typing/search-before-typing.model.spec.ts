import type {
    PlaybackPositionData,
    PortalActivityItem,
} from '@iptvnator/shared/interfaces';
import {
    BEFORE_TYPING,
    buildSearchDoors,
    buildSearchResumeRow,
    isResumableRecentItem,
    playbackPositionsReloadKey,
} from './search-before-typing.model';

const DISK = { files: 5, sizeValue: '9,1', sizeUnitKey: 'X.GB' };

describe('buildSearchDoors', () => {
    it('opens the active Xtream account’s Films, Séries and live channels, then the Bibliothèque', () => {
        const doors = buildSearchDoors({
            account: { provider: 'xtreams', playlistId: 'acc-1' },
            supportsDownloads: true,
            disk: DISK,
            diskSize: '9,1 Go',
        });

        expect(
            doors.map((door) => [door.key, door.link, door.queryParams])
        ).toEqual([
            ['movies', ['/workspace', 'xtreams', 'acc-1', 'vod'], undefined],
            ['series', ['/workspace', 'xtreams', 'acc-1', 'series'], undefined],
            ['live', ['/workspace', 'xtreams', 'acc-1', 'live'], undefined],
            ['disk', ['/workspace/downloads'], { view: 'disk' }],
        ]);
        expect(doors[0].meta).toEqual({
            key: `${BEFORE_TYPING}.DOOR_PROVIDER`,
        });
        expect(doors[2].meta).toEqual({
            key: `${BEFORE_TYPING}.DOOR_LIVE_HINT`,
        });
        expect(doors[3].meta).toEqual({
            key: `${BEFORE_TYPING}.DOOR_DISK_OTHER`,
            params: { count: 5, size: '9,1 Go' },
        });
    });

    it('goes where the bar’s « Direct » goes for each provider, without Films and Séries for an M3U list', () => {
        const live = (provider: 'stalker' | 'playlists') =>
            buildSearchDoors({
                account: { provider, playlistId: 'p' },
                supportsDownloads: false,
                disk: null,
                diskSize: '',
            });

        expect(live('stalker').map((door) => door.link)).toEqual([
            ['/workspace', 'stalker', 'p', 'vod'],
            ['/workspace', 'stalker', 'p', 'series'],
            ['/workspace', 'stalker', 'p', 'itv'],
        ]);
        expect(live('playlists').map((door) => door.link)).toEqual([
            ['/workspace', 'playlists', 'p', 'all'],
        ]);
    });

    it('keeps the disk door alone without an account, and says when the disk is empty or holds one file', () => {
        const disk = (files: number) =>
            buildSearchDoors({
                account: null,
                supportsDownloads: true,
                disk: { ...DISK, files },
                diskSize: '1,2 Go',
            });

        expect(disk(0).map((door) => door.key)).toEqual(['disk']);
        expect(disk(0)[0].meta).toEqual({
            key: `${BEFORE_TYPING}.DOOR_DISK_EMPTY`,
        });
        expect(disk(1)[0].meta).toEqual({
            key: `${BEFORE_TYPING}.DOOR_DISK_ONE`,
            params: { size: '1,2 Go' },
        });
    });

    it('says nothing on the disk door until the Bibliothèque’s count is known, never « rien encore » before', () => {
        const [door] = buildSearchDoors({
            account: null,
            supportsDownloads: true,
            disk: 'reading',
            diskSize: '',
        });

        expect(door.key).toBe('disk');
        expect(door.meta).toBeNull();
    });
});

describe('the Accueil’s rules for « Reprendre », kept on the Search page', () => {
    const items = [
        { playlist_id: 'b', type: 'series', xtream_id: 7 },
        { playlist_id: 'a', type: 'live', xtream_id: 3 },
        { playlist_id: 'a', type: 'movie', xtream_id: 9 },
        { playlist_id: 'a', type: 'movie', xtream_id: 2 },
    ] as PortalActivityItem[];

    it('shows films and series only, and keys the positions on them alone', () => {
        expect(items.map(isResumableRecentItem)).toEqual([
            true,
            false,
            true,
            true,
        ]);
        expect(playbackPositionsReloadKey(items)).toBe(
            'a::movie::2|a::movie::9|b::series::7'
        );
        expect(playbackPositionsReloadKey([...items].reverse())).toBe(
            playbackPositionsReloadKey(items)
        );
    });

    it('answers as the Accueil’s own (dashboard-playback.utils.ts)', async () => {
        // Loaded as the app loads it: on demand.
        const accueil = await import('@iptvnator/workspace/dashboard/feature');

        expect(items.map(isResumableRecentItem)).toEqual(
            items.map(accueil.isContinueWatchingRecentItem)
        );
        expect(playbackPositionsReloadKey(items)).toBe(
            accueil.buildPlaybackPositionReloadKey(items)
        );
    });
});

describe('buildSearchResumeRow', () => {
    const movie: PortalActivityItem = {
        id: 9,
        title: 'Sous la Glace',
        type: 'movie',
        playlist_id: 'acc-1',
        category_id: 3,
        xtream_id: 9,
        poster_url: ' https://img.example.test/glace.jpg ',
    };

    function position(
        overrides: Partial<PlaybackPositionData>
    ): PlaybackPositionData {
        return {
            contentXtreamId: 9,
            contentType: 'vod',
            playlistId: 'acc-1',
            positionSeconds: 4860,
            durationSeconds: 6000,
            ...overrides,
        } as PlaybackPositionData;
    }

    it('writes the title, its track and the time left as « reste 19 min »', () => {
        expect(buildSearchResumeRow(movie, position({}))).toEqual({
            id: 'acc-1:movie:9:',
            title: 'Sous la Glace',
            episode: null,
            posterUrl: 'https://img.example.test/glace.jpg',
            progress: 81,
            remaining: {
                key: `${BEFORE_TYPING}.REMAINING_MINUTES`,
                params: { minutes: 19 },
            },
        });
    });

    it('names the episode a series is on, and leaves the track out without a duration', () => {
        const row = buildSearchResumeRow(
            { ...movie, type: 'series', poster_url: '  ' },
            position({ seasonNumber: 1, episodeNumber: 2, durationSeconds: 0 })
        );

        expect(row.episode).toEqual({ season: 1, episode: 2 });
        expect(row.posterUrl).toBeNull();
        expect(row.progress).toBeNull();
        expect(row.remaining).toBeNull();
    });

    it('a movie never shows an episode, even with episode numbers on its position', () => {
        expect(
            buildSearchResumeRow(
                movie,
                position({ seasonNumber: 1, episodeNumber: 2 })
            ).episode
        ).toBeNull();
    });
});
