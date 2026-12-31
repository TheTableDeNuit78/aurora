import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import {
    buildSerialEpisodePlayback,
    type SerialEpisodePlaybackRequest,
} from './serial-episode-playback';

function request(info: unknown): SerialEpisodePlaybackRequest {
    return {
        playlist: {
            id: 'playlist-1',
            userAgent: 'VLC/3.0',
            referrer: undefined,
            origin: undefined,
        } as SerialEpisodePlaybackRequest['playlist'],
        selectedItem: {
            series_id: 42,
            info: { cover: 'http://img.example/cover.jpg' },
            episodes: {},
        } as unknown as XtreamSerieDetailsView,
        episode: {
            id: '7',
            title: 'S01E02',
            season: 1,
            episode_num: 2,
            container_extension: 'mkv',
            info,
        } as unknown as XtreamSerieEpisode,
        streamUrl: 'http://provider.example/series/u/p/7.mkv',
        startTime: 90,
    };
}

describe('buildSerialEpisodePlayback (C329 a, the announced sound)', () => {
    it.each([
        [
            'the scan object',
            { audio: { codec_name: 'eac3', channels: 6 } },
            'eac3',
        ],
        ['the list a panel sends', { audio: ['E-AC3'] }, 'E-AC3'],
    ])('carries the sound the provider names in %s', (_label, info, codec) => {
        const { playback } = buildSerialEpisodePlayback(request(info));

        expect(playback.audioCodec).toBe(codec);
        expect(playback).toMatchObject({
            streamUrl: 'http://provider.example/series/u/p/7.mkv',
            title: 'S01E02',
            startTime: 90,
            userAgent: 'VLC/3.0',
        });
    });

    it.each([
        ['an empty list for info', []],
        ['no info', undefined],
        ['no sound in it', { duration: '00:42:00' }],
        ['an empty name', { audio: { codec_name: '' } }],
    ])(
        'carries no sound key with %s: the playback is as before',
        (_label, info) => {
            const { playback } = buildSerialEpisodePlayback(request(info));

            expect('audioCodec' in playback).toBe(false);
        }
    );
});

// « Changer de source tout seul » for the series (Hugo, 31 Dec 2026).
it('reads the file of another copy as its account and its sheet say, and stays the episode he opened', () => {
    const opened = {
        ...request({ audio: { codec_name: 'aac' }, duration: '00:40:00' }),
        knownDurationSeconds: 2400,
    };
    const copy = {
        sourceId: 'playlist-2:xtream:77',
        playlist: { id: 'playlist-2', userAgent: 'Other/1.0' },
        seriesId: 77,
        episode: {
            ...opened.episode,
            id: '70',
            info: { audio: { codec_name: 'eac3' }, duration: '00:43:21' },
        },
        streamUrl: 'http://other.example/70.mkv',
    } as unknown as SerialEpisodePlaybackRequest['copy'];

    const own = buildSerialEpisodePlayback(opened).playback;
    expect(own).toMatchObject({
        audioCodec: 'aac',
        knownDurationSeconds: 2400,
    });
    expect('readFrom' in own).toBe(false);

    const { playback } = buildSerialEpisodePlayback({ ...opened, copy });
    expect(playback).toMatchObject({
        title: 'S01E02',
        contentInfo: own.contentInfo,
        readFrom: {
            playlistId: 'playlist-2',
            contentXtreamId: 70,
            contentType: 'episode',
            seriesXtreamId: 77,
            seasonNumber: 1,
            episodeNumber: 2,
        },
        userAgent: 'Other/1.0',
        audioCodec: 'eac3',
        // Never the length measured on the other file.
        knownDurationSeconds: 2601,
    });
});

describe('buildSerialEpisodePlayback (3R-DBZ-NAL-3-OCTETS, the picture’s NAL length size)', () => {
    it('carries the size the scan states for an H.264 picture (Dragon Ball Z, episode 1: "3")', () => {
        const { playback } = buildSerialEpisodePlayback(
            request({
                video: {
                    codec_name: 'h264',
                    is_avc: 'true',
                    nal_length_size: '3',
                },
                audio: { codec_name: 'vorbis' },
            })
        );

        expect(playback.videoNalLengthSize).toBe(3);
        expect(playback.audioCodec).toBe('vorbis');
    });

    it.each([
        [
            'another codec',
            { video: { codec_name: 'hevc', nal_length_size: '4' } },
        ],
        ['the list a panel sends', { video: ['H.264'] }],
        ['no size', { video: { codec_name: 'h264' } }],
        [
            'a size out of 1-4',
            { video: { codec_name: 'h264', nal_length_size: '0' } },
        ],
        ['no info', undefined],
    ])('carries no size key with %s', (_label, info) => {
        const { playback } = buildSerialEpisodePlayback(request(info));

        expect(playback).not.toHaveProperty('videoNalLengthSize');
    });
});

describe('buildSerialEpisodePlayback (3R-REPRISE-BANDEAU-ABSENT, the length known from a viewing before)', () => {
    it("carries the saved position's length next to its resume point", () => {
        const { playback } = buildSerialEpisodePlayback({
            ...request(undefined),
            knownDurationSeconds: 2712,
        });

        expect(playback.knownDurationSeconds).toBe(2712);
        expect(playback.startTime).toBe(90);
    });

    it.each([
        ['without one', undefined],
        ['with 0', 0],
        ['with NaN', Number.NaN],
        ['with an unusable one (Infinity)', Number.POSITIVE_INFINITY],
        ['with -Infinity', Number.NEGATIVE_INFINITY],
        ['with a negative one', -5],
        ['with the 1 s « mark watched » saves', 1],
    ])('carries no length key %s', (_label, knownDurationSeconds) => {
        const { playback } = buildSerialEpisodePlayback({
            ...request(undefined),
            knownDurationSeconds,
        });

        expect(playback).not.toHaveProperty('knownDurationSeconds');
        expect(playback.startTime).toBe(90);
    });

    // 3R-REPRENDRE-PC-VERIFIE-F1: without a length, the relay's stream cut
    // after 2 s was the episode's end: saved at 2 s of 2 s, watched.
    it.each([
        ['at a first viewing', undefined, '00:43:21', 2601],
        ['over the 1 s « mark watched » saves', 1, '00:43:21', 2601],
        ['over a cut stream’s 2 s', 2, '00:43:21', 2601],
        ['never over a measured one', 2598, '00:43:21', 2598],
        ['but no rounded « 43 min »', undefined, '43 min', undefined],
        ['but no empty clock', undefined, '00:00:00', undefined],
    ])(
        'carries the length the provider states, %s',
        (_label, knownDurationSeconds, duration, expected) => {
            const { playback } = buildSerialEpisodePlayback({
                // TMDB's rounded runtime, where the provider states none.
                ...request({ duration, duration_secs: 2640 }),
                knownDurationSeconds,
            });

            expect(playback.knownDurationSeconds).toBe(expected);
        }
    );
});
