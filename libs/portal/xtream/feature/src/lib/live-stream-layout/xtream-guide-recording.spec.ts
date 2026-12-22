import { TestBed } from '@angular/core/testing';
import { XtreamUrlService } from '@iptvnator/portal/xtream/data-access';
import type { EpgGuideChannel } from '@iptvnator/ui/epg';
import {
    injectXtreamGuideRecording,
    xtreamGuideRecordingTarget,
    type XtreamGuideRecordingPlaylist,
} from './xtream-guide-recording';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

const playlist: XtreamGuideRecordingPlaylist = {
    id: 'synthetic-portal',
    name: '  Synthetic Portal  ',
    serverUrl: 'http://provider.example',
    username: 'sample',
    password: 'secret',
    userAgent: 'Synthetic Agent',
    referrer: 'http://referrer.example',
    origin: 'http://origin.example',
};
const item = {
    id: 11,
    xtream_id: 101,
    category_id: 7,
    title: 'Synthetic One',
    stream_icon: ' http://logo.example/one.png ',
} as XtreamLiveChannelItem;
const row: EpgGuideChannel = {
    id: '101',
    number: 1,
    name: 'Synthetic One',
    logoUrl: null,
    epgKey: '7:101:',
};

describe('xtreamGuideRecordingTarget', () => {
    const constructLiveUrl = jest.fn(
        (_: unknown, id: number, format?: string) =>
            `http://provider.example/live/sample/secret/${id}.${format}`
    );

    it('records the live stream in MPEG-TS, with the account headers and the tab labels', () => {
        expect(
            xtreamGuideRecordingTarget(
                { constructLiveUrl },
                playlist,
                item,
                'Synthetic One'
            )
        ).toEqual({
            url: 'http://provider.example/live/sample/secret/101.ts',
            userAgent: 'Synthetic Agent',
            referer: 'http://referrer.example',
            origin: 'http://origin.example',
            channelName: 'Synthetic One',
            channelLogoUrl: 'http://logo.example/one.png',
            playlistId: 'synthetic-portal',
            playlistName: 'Synthetic Portal',
            sourceType: 'xtream',
            epgChannelId: 'xtream:synthetic-portal:101',
        });
        expect(constructLiveUrl).toHaveBeenCalledWith(playlist, 101, 'ts');
    });

    it('prefers the poster, falls back to the title, and sends no empty header', () => {
        const target = xtreamGuideRecordingTarget(
            { constructLiveUrl },
            {
                ...playlist,
                name: null,
                title: 'Titled Portal',
                userAgent: undefined,
                referrer: undefined,
                origin: undefined,
            },
            { ...item, poster_url: 'http://logo.example/poster.png' },
            'Synthetic One'
        );
        expect(target).toMatchObject({
            channelLogoUrl: 'http://logo.example/poster.png',
            playlistName: 'Titled Portal',
            userAgent: null,
            referer: null,
            origin: null,
        });
    });

    it('offers nothing without an account, a stream id or a URL', () => {
        const urls = { constructLiveUrl };
        expect(xtreamGuideRecordingTarget(urls, null, item, 'x')).toBeNull();
        expect(
            xtreamGuideRecordingTarget(urls, playlist, undefined, 'x')
        ).toBeNull();
        expect(
            xtreamGuideRecordingTarget(
                urls,
                playlist,
                { ...item, xtream_id: 0 },
                'x'
            )
        ).toBeNull();
        expect(
            xtreamGuideRecordingTarget(
                { constructLiveUrl: () => '' },
                playlist,
                item,
                'x'
            )
        ).toBeNull();
    });
});

describe('injectXtreamGuideRecording', () => {
    it('takes the URL service at the pick only, and names the row as the guide does', () => {
        const constructLiveUrl = jest.fn(
            () => 'http://provider.example/101.ts'
        );
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamUrlService, useValue: { constructLiveUrl } },
            ],
        });
        const itemOf = jest.fn((channel: EpgGuideChannel) =>
            channel.id === '101' ? item : undefined
        );
        const recordingTarget = TestBed.runInInjectionContext(() =>
            injectXtreamGuideRecording(
                itemOf,
                () => playlist,
                (picked) => `Shown ${picked.title}`
            )
        );
        expect(constructLiveUrl).not.toHaveBeenCalled();

        expect(recordingTarget(row)).toMatchObject({
            url: 'http://provider.example/101.ts',
            channelName: 'Shown Synthetic One',
        });
        expect(recordingTarget({ ...row, id: '999' })).toBeNull();
        expect(constructLiveUrl).toHaveBeenCalledTimes(1);
    });
});
