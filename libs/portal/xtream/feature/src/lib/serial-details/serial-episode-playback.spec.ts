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
        ['the scan object', { audio: { codec_name: 'eac3', channels: 6 } }, 'eac3'],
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
    ])('carries no sound key with %s: the playback is as before', (_label, info) => {
        const { playback } = buildSerialEpisodePlayback(request(info));

        expect('audioCodec' in playback).toBe(false);
    });
});
