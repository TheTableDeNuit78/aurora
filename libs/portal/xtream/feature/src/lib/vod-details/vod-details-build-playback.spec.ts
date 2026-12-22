import type { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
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

const build = (info: unknown) =>
    buildXtreamVodPlayback({
        vodItem: film(info),
        playlist,
        streamUrlOf: () => 'http://provider.example/movie/u/p/501.mkv',
        routeVodId: 501,
        position: null,
    });

describe('buildXtreamVodPlayback (C329 a, the announced sound)', () => {
    it.each([
        ['the scan object', { name: 'Un film', audio: { codec_name: 'ac3' } }, 'ac3'],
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
    ])('carries no sound key with %s: the playback is as before', (_label, info) => {
        const playback = build(info);

        expect(playback).not.toBeNull();
        expect('audioCodec' in (playback ?? {})).toBe(false);
    });
});
