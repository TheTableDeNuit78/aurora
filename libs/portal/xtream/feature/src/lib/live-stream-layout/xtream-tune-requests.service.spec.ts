import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import type { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';
import { XtreamTuneRequests } from './xtream-tune-requests.service';

describe('Xtream tune requests', () => {
    const account = {
        id: 'synthetic-playlist',
        serverUrl: 'https://example.test',
        username: 'synthetic-user',
        password: 'synthetic-password',
    };
    const currentPlaylist = signal<typeof account | null>(account);
    let requests: XtreamTuneRequests;

    beforeEach(() => {
        currentPlaylist.set(account);
        TestBed.configureTestingModule({
            providers: [
                XtreamTuneRequests,
                { provide: XtreamStore, useValue: { currentPlaylist } },
            ],
        });
        requests = TestBed.inject(XtreamTuneRequests);
    });

    it.each(['new tune', 'Stop', 'owner edit', 'account closed'] as const)(
        'retires a request after %s',
        (event) => {
            const request = requests.begin();
            expect(requests.isCurrent(request)).toBe(true);
            if (event === 'new tune') requests.begin();
            else if (event === 'Stop') requests.invalidate();
            else if (event === 'owner edit')
                currentPlaylist.set({
                    ...account,
                    serverUrl: 'https://updated.example.test',
                });
            else currentPlaylist.set(null);
            expect(requests.isCurrent(request)).toBe(false);
        }
    );

    it('keeps a request current while the same account stays open', () => {
        const request = requests.begin();
        currentPlaylist.set({ ...account });
        expect(requests.isCurrent(request)).toBe(true);
    });

    it('drops an inline callback on Stop and consumes a valid callback once', () => {
        const stopped = jest.fn();
        requests.confirmInlineWhenReady(stopped, false);
        requests.invalidate();
        requests.confirmInline();
        expect(stopped).not.toHaveBeenCalled();
        const current = jest.fn();
        requests.confirmInlineWhenReady(current, false);
        requests.confirmInline();
        requests.confirmInline();
        expect(current).toHaveBeenCalledTimes(1);
    });

    // 3R-LECTEURS-P18F-2-3: Direct plays every channel in the app, so the
    // guide only ever tunes Direct's own player — no MPV/VLC handoff left.
    describe('the guide bound to Direct', () => {
        const news: XtreamLiveChannelItem = {
            xtream_id: 1,
            category_id: 10,
            name: 'News',
        };
        const newsElsewhere: XtreamLiveChannelItem = {
            ...news,
            category_id: 20,
        };
        const sport: XtreamLiveChannelItem = {
            xtream_id: 2,
            category_id: 10,
            name: 'Sport',
        };

        function bindGuide(playing: XtreamLiveChannelItem | null) {
            const bind = jest.fn<
                void,
                Parameters<XtreamEpgGuideSourceService['bind']>
            >();
            const view = {
                playingLiveChannel: jest.fn(() => playing),
                selectInlineCopy: jest.fn(),
                confirmInline: jest.fn(),
                tune: jest.fn(),
                playArchive: jest.fn(),
                replayAhead: jest.fn(),
            };
            requests.bindGuide(
                { bind } as unknown as XtreamEpgGuideSourceService,
                view
            );
            expect(bind).toHaveBeenCalledTimes(1);
            const [play, canRetuneActive, ...archive] = bind.mock.calls[0];
            return { view, play, canRetuneActive, archive };
        }

        it.each([
            ['another channel plays', news],
            ['nothing plays', null],
        ] as const)('tunes the picked channel when %s', (_case, playing) => {
            const { view, play } = bindGuide(playing);
            const done = jest.fn();
            play(sport, [news, sport], done);
            expect(view.tune).toHaveBeenCalledWith(sport, [news, sport], done);
            expect(view.confirmInline).not.toHaveBeenCalled();
            expect(view.selectInlineCopy).not.toHaveBeenCalled();
        });

        it('confirms the channel already playing without starting it again', () => {
            const { view, play } = bindGuide(news);
            const pending = requests.begin();
            const done = jest.fn();
            play({ ...news }, [news], done);
            expect(view.tune).not.toHaveBeenCalled();
            expect(view.selectInlineCopy).not.toHaveBeenCalled();
            expect(view.confirmInline).toHaveBeenCalledWith(done);
            // A start still on its way for the earlier pick is retired.
            expect(requests.isCurrent(pending)).toBe(false);
        });

        it('moves the panel to another copy of the playing channel, without a restart', () => {
            const { view, play } = bindGuide(news);
            const done = jest.fn();
            play(newsElsewhere, [newsElsewhere], done);
            expect(view.tune).not.toHaveBeenCalled();
            expect(view.selectInlineCopy).toHaveBeenCalledWith(newsElsewhere);
            expect(view.confirmInline).toHaveBeenCalledWith(done);
        });

        it('lets the guide restart the playing channel only to watch it live', () => {
            const { canRetuneActive } = bindGuide(news);
            expect(canRetuneActive?.(true)).toBe(true);
            expect(canRetuneActive?.(false)).toBe(false);
            expect(canRetuneActive?.()).toBe(false);
        });

        it('hands a catch-up programme to the view, and its button as it goes down', () => {
            const { view, archive } = bindGuide(news);
            expect(archive).toEqual([view.playArchive, view.replayAhead]);
        });
    });
});
