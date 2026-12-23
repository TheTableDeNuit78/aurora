import type { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import type {
    PlaybackPositionData,
    XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import { buildXtreamVodPlayback } from './vod-details-build-playback';

function film(info: unknown): XtreamVodDetails {
    return {
        info,
        movie_data: {
            stream_id: 501,
            name: 'Un film',
            container_extension: 'mkv',
        },
    } as unknown as XtreamVodDetails;
}

const playlist = {
    id: 'playlist-1',
    userAgent: 'VLC/3.0',
} as XtreamPlaylistData;

const build = (
    info: unknown,
    position: PlaybackPositionData | null = null,
    savedLengthSeconds?: number,
    savedAudioCodec?: string | null
) =>
    buildXtreamVodPlayback({
        vodItem: film(info),
        playlist,
        streamUrlOf: () => 'http://provider.example/movie/u/p/501.mkv',
        routeVodId: 501,
        position,
        savedLengthSeconds,
        savedAudioCodec,
    });

describe('buildXtreamVodPlayback (C329 a, the announced sound)', () => {
    it.each([
        [
            'the scan object',
            { name: 'Un film', audio: { codec_name: 'ac3' } },
            'ac3',
        ],
        ['the list a panel sends', { name: 'Un film', audio: ['DTS'] }, 'DTS'],
    ])('carries the sound the provider names in %s', (_label, info, codec) => {
        const playback = build(info);

        expect(playback?.audioCodec).toBe(codec);
        expect(playback?.streamUrl).toBe(
            'http://provider.example/movie/u/p/501.mkv'
        );
    });

    it.each([
        ['an empty list for info', []],
        ['no sound in it', { name: 'Un film' }],
    ])(
        'carries no sound key with %s: the playback is as before',
        (_label, info) => {
            const playback = build(info);

            expect(playback).not.toBeNull();
            expect('audioCodec' in (playback ?? {})).toBe(false);
        }
    );
});

describe('buildXtreamVodPlayback (5-FILM-SON-RETENU-APRES-FERMETURE, the sound read at a viewing before)', () => {
    const announced = { name: 'Un film', audio: { codec_name: 'aac' } };

    it.each([
        ['the provider names none: the row’s', [], 'ac3', 'ac3'],
        ['the provider names one: its own', announced, 'ac3', 'aac'],
    ])('%s', (_label, info, saved, expected) => {
        expect(build(info, null, undefined, saved)?.audioCodec).toBe(expected);
    });

    it.each([undefined, null, ''])(
        'carries no sound key when the row has none (%p)',
        (saved) => {
            expect(build([], null, undefined, saved)).not.toHaveProperty(
                'audioCodec'
            );
        }
    );
});

describe('buildXtreamVodPlayback (3R-DBZ-NAL-3-OCTETS, the picture’s NAL length size)', () => {
    it('carries the size the scan states for an H.264 picture', () => {
        const playback = build({
            name: 'Un film',
            video: { codec_name: 'h264', nal_length_size: '3' },
        });

        expect(playback?.videoNalLengthSize).toBe(3);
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
            { video: { codec_name: 'h264', nal_length_size: 5 } },
        ],
        ['an empty list for info', []],
    ])('carries no size key with %s', (_label, info) => {
        const playback = build(info);

        expect(playback).not.toBeNull();
        expect(playback).not.toHaveProperty('videoNalLengthSize');
    });
});

describe('buildXtreamVodPlayback (3R-REPRISE-BANDEAU-ABSENT, the length known from a viewing before)', () => {
    const resume = (saved: PlaybackPositionData | null) =>
        build({ name: 'Un film' }, saved);
    const savedPosition = (
        durationSeconds: number | undefined
    ): PlaybackPositionData => ({
        contentXtreamId: 501,
        contentType: 'vod',
        positionSeconds: 14,
        ...(durationSeconds === undefined ? {} : { durationSeconds }),
    });

    it("carries the saved position's length next to its resume point", () => {
        const playback = resume(savedPosition(10690));

        expect(playback?.startTime).toBe(14);
        expect(playback?.knownDurationSeconds).toBe(10690);
    });

    it.each([
        undefined,
        0,
        -1,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
    ])(
        'carries no length key when the saved length is unusable (%p)',
        (durationSeconds) => {
            const playback = resume(savedPosition(durationSeconds));

            expect(playback).not.toHaveProperty('knownDurationSeconds');
            expect(playback?.startTime).toBe(14);

            const restart = build({ name: 'Un film' }, null, durationSeconds);

            expect(restart).not.toHaveProperty('knownDurationSeconds');
            expect(restart).not.toHaveProperty('startTime');
        }
    );

    it('carries no length key without a saved position', () => {
        const playback = resume(null);

        expect(playback).not.toHaveProperty('knownDurationSeconds');
    });

    it('carries the saved length without a resume point (Restart on a film seen before)', () => {
        const playback = build({ name: 'Un film' }, null, 10690);

        expect(playback?.knownDurationSeconds).toBe(10690);
        expect(playback).not.toHaveProperty('startTime');
    });

    // 3R-REPRENDRE-PC-VERIFIE-F1: « Un bon avocat » sends its minutes as
    // `duration_secs`; its clock is the length.
    it('carries the length the provider states for a film never seen, or only marked watched', () => {
        const info = {
            name: 'Un film',
            duration: '02:01:00',
            duration_secs: 121,
        };

        expect(build(info)?.knownDurationSeconds).toBe(7260);
        expect(build(info, null, 1)?.knownDurationSeconds).toBe(7260);
        expect(build(info, null, 7244)?.knownDurationSeconds).toBe(7244);
    });

    it("prefers the resume row's length over the saved one", () => {
        const playback = build({ name: 'Un film' }, savedPosition(2712), 10690);

        expect(playback?.knownDurationSeconds).toBe(2712);
        expect(playback?.startTime).toBe(14);
    });
});
