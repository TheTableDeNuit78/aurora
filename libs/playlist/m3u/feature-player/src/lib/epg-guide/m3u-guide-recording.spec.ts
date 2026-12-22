import type { Channel, PlaylistMeta } from '@iptvnator/shared/interfaces';
import { m3uGuideRecordingTarget } from './m3u-guide-recording';

const playlist = {
    _id: 'synthetic-m3u',
    title: '  Synthetic List  ',
    userAgent: 'List Agent',
    referrer: 'http://list-referrer.example',
    origin: 'http://list-origin.example',
} as PlaylistMeta;

function channel(patch: Partial<Channel> = {}): Channel {
    return {
        id: 'one',
        url: 'http://stream.example/one.m3u8',
        name: 'Synthetic One',
        group: { title: 'News' },
        tvg: {
            id: 'one.example',
            name: 'Synthetic One',
            url: '',
            logo: ' http://logo.example/one.png ',
            rec: '',
        },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
        epgParams: '',
        ...patch,
    } as Channel;
}

describe('m3uGuideRecordingTarget', () => {
    it('records the stream with the playlist headers and the labels of the tab', () => {
        expect(
            m3uGuideRecordingTarget(channel(), playlist, 'Synthetic One')
        ).toEqual({
            url: 'http://stream.example/one.m3u8',
            userAgent: 'List Agent',
            referer: 'http://list-referrer.example',
            origin: 'http://list-origin.example',
            channelName: 'Synthetic One',
            channelLogoUrl: 'http://logo.example/one.png',
            playlistId: 'synthetic-m3u',
            playlistName: 'Synthetic List',
            sourceType: 'm3u',
            epgChannelId: 'one.example',
        });
    });

    it("lets the channel's own #EXTVLCOPT headers win over the playlist's", () => {
        const target = m3uGuideRecordingTarget(
            channel({
                http: {
                    referrer: 'http://channel-referrer.example',
                    'user-agent': 'Channel Agent',
                    origin: '',
                },
            }),
            playlist,
            'Synthetic One'
        );
        expect(target).toMatchObject({
            userAgent: 'Channel Agent',
            referer: 'http://channel-referrer.example',
            origin: 'http://list-origin.example',
        });
    });

    it('offers nothing for a stream the recorder cannot open, or no channel', () => {
        for (const url of [
            'rtmp://stream.example/one',
            'udp://@239.0.0.1:1234',
            ' ',
        ]) {
            expect(
                m3uGuideRecordingTarget(channel({ url }), playlist, 'x')
            ).toBeNull();
        }
        expect(m3uGuideRecordingTarget(undefined, playlist, 'x')).toBeNull();
    });

    it('still records without an open playlist, with no headers or labels', () => {
        expect(m3uGuideRecordingTarget(channel(), null, 'x')).toMatchObject({
            url: 'http://stream.example/one.m3u8',
            userAgent: null,
            playlistId: undefined,
            playlistName: undefined,
        });
    });
});
