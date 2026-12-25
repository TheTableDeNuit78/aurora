import { Injector, runInInjectionContext } from '@angular/core';
import { Actions } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { StorageMap } from '@ngx-pwa/local-storage';
import { EpgService } from '@iptvnator/epg/data-access';
import { DataService } from '@iptvnator/services';
import { Channel, EpgProgram } from '@iptvnator/shared/interfaces';
import { isObservable, of, Subject, type Observable } from 'rxjs';
import { ChannelActions, EpgActions } from './actions';
import { PlaylistEffects } from './effects';
import { resolveExternalPlayerHttpHeaders } from './external-player-payload.util';
import { resolveActiveEpgProgramAction } from './resolve-active-epg-program.util';
import { selectActive, selectActivePlaylist } from './selectors';

describe('resolveExternalPlayerHttpHeaders', () => {
    // The request headers of the web player's playback payload. Carried over
    // from buildExternalPlayerPayload, gone with MPV and VLC
    // (3R-LECTEURS-P18F-2-3): the same five header cases, without url/title.
    const activeChannel: Channel = {
        id: 'channel-1',
        name: 'Sample TV',
        url: 'https://streams.example.com/live.m3u8',
        group: { title: 'News' },
        tvg: {
            id: 'sample-tv',
            name: 'Sample TV',
            url: '',
            logo: '',
            rec: '3',
        },
        catchup: {
            type: 'shift',
            days: '3',
        },
        timeshift: '3',
        http: {
            referrer: 'https://referrer.example.com',
            'user-agent': 'Codex Test Agent',
            origin: 'https://origin.example.com',
        },
        radio: 'false',
        epgParams: '',
    };

    const playlistMeta = {
        userAgent: 'Playlist Agent/2.0',
        referrer: 'https://playlist-referrer.example.com',
        origin: 'https://playlist-origin.example.com',
    };

    it('takes the channel headers when no playlist fallback is given', () => {
        expect(resolveExternalPlayerHttpHeaders(activeChannel)).toEqual({
            'user-agent': 'Codex Test Agent',
            referer: 'https://referrer.example.com',
            origin: 'https://origin.example.com',
        });
    });

    it('falls back to the playlist headers when the channel has none', () => {
        const bareChannel: Channel = {
            ...activeChannel,
            http: { referrer: '', 'user-agent': '', origin: '' },
        };

        expect(
            resolveExternalPlayerHttpHeaders(bareChannel, playlistMeta)
        ).toEqual({
            'user-agent': 'Playlist Agent/2.0',
            referer: 'https://playlist-referrer.example.com',
            origin: 'https://playlist-origin.example.com',
        });
    });

    it('keeps channel-level #EXTVLCOPT headers over the playlist fallback', () => {
        expect(
            resolveExternalPlayerHttpHeaders(activeChannel, playlistMeta)
        ).toEqual({
            'user-agent': 'Codex Test Agent',
            referer: 'https://referrer.example.com',
            origin: 'https://origin.example.com',
        });
    });

    it('treats whitespace-only values as absent on both levels', () => {
        const bareChannel: Channel = {
            ...activeChannel,
            http: { referrer: '  ', 'user-agent': '  ', origin: '' },
        };

        expect(
            resolveExternalPlayerHttpHeaders(bareChannel, {
                userAgent: '  ',
                referrer: undefined,
                origin: 'https://playlist-origin.example.com',
            })
        ).toEqual({
            'user-agent': undefined,
            referer: undefined,
            origin: 'https://playlist-origin.example.com',
        });
    });

    it('mixes per-header: each header falls back independently', () => {
        const partialChannel: Channel = {
            ...activeChannel,
            http: {
                'user-agent': 'Codex Test Agent',
                referrer: '',
                origin: '',
            },
        };

        expect(
            resolveExternalPlayerHttpHeaders(partialChannel, playlistMeta)
        ).toEqual({
            'user-agent': 'Codex Test Agent',
            referer: 'https://playlist-referrer.example.com',
            origin: 'https://playlist-origin.example.com',
        });
    });

    it('gives nothing for a missing channel and no playlist', () => {
        expect(resolveExternalPlayerHttpHeaders(null)).toEqual({
            'user-agent': undefined,
            referer: undefined,
            origin: undefined,
        });
    });
});

// MPV and VLC have left the app (3R-LECTEURS-HTML5-SEUL-F5,
// 3R-LECTEURS-P18F-2-3). The settings store moves an MPV/VLC choice to the
// built-in player only once its load is over, and again next time when that
// save fails: until then the stored settings still name MPV or VLC. No m3u
// action may open an external player from them.
describe('PlaylistEffects with stored settings that still name MPV or VLC', () => {
    const channel: Channel = {
        id: 'channel-1',
        name: 'Sample TV',
        url: 'https://streams.example.com/live.m3u8',
        group: { title: 'News' },
        tvg: {
            id: 'sample-tv',
            name: 'Sample TV',
            url: '',
            logo: '',
            rec: '3',
        },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
        epgParams: '',
    } as Channel;

    function setUp(player: string) {
        const actions$ = new Subject<unknown>();
        const sendIpcEvent = jest.fn();
        const getChannelPrograms = jest.fn();
        const injector = Injector.create({
            parent: { get: () => ({}) } as unknown as Injector,
            providers: [
                { provide: Actions, useValue: new Actions(actions$) },
                {
                    provide: Store,
                    useValue: {
                        select: (selector: unknown) =>
                            of(
                                selector === selectActive
                                    ? channel
                                    : selector === selectActivePlaylist
                                      ? { userAgent: 'Playlist Agent/2.0' }
                                      : undefined
                            ),
                    },
                },
                {
                    provide: StorageMap,
                    useValue: {
                        get: () => of({ player }),
                    },
                },
                { provide: DataService, useValue: { sendIpcEvent } },
                { provide: EpgService, useValue: { getChannelPrograms } },
            ],
        });
        const effects = runInInjectionContext(
            injector,
            () => new PlaylistEffects()
        );
        const emitted: unknown[] = [];
        // Every effect of the class, so that one added later is held to it.
        const subscriptions = Object.values(effects)
            .filter((value): value is Observable<unknown> =>
                isObservable(value)
            )
            .map((effect$) =>
                effect$.subscribe((action) => emitted.push(action))
            );
        return {
            actions$,
            emitted,
            sendIpcEvent,
            getChannelPrograms,
            stop: () => subscriptions.forEach((s) => s.unsubscribe()),
        };
    }

    // The old launch waited for the settings read: let it settle.
    const settle = () => new Promise((resolve) => setTimeout(resolve));

    it.each(['mpv', 'vlc'])(
        'plays a channel, an archive and back-to-live without opening %s',
        async (player) => {
            const run = setUp(player);

            run.actions$.next(
                ChannelActions.setActiveChannel({
                    channel,
                    startPlayback: true,
                })
            );
            run.actions$.next(
                EpgActions.setActivePlaybackUrl({
                    playbackUrl: `${channel.url}?utc=1751698800`,
                })
            );
            run.actions$.next(EpgActions.returnToLivePlayback());
            await settle();

            // Neither OPEN_MPV_PLAYER nor OPEN_VLC_PLAYER, nor anything else.
            expect(run.sendIpcEvent).not.toHaveBeenCalled();
            // The built-in player keeps its part of the activation.
            expect(run.getChannelPrograms).toHaveBeenCalledWith('sample-tv');
            expect(run.emitted).toContainEqual(
                ChannelActions.setActiveChannelSuccess({ channel })
            );
            // One the guide cannot be asked about is told too: the previous
            // one's programmes leave (5-M3U-PROGRAMME-DE-LA-CHAINE-D-AVANT-F2).
            run.actions$.next(
                ChannelActions.setActiveChannel({
                    channel: { ...channel, name: '', tvg: undefined } as never,
                })
            );
            expect(run.getChannelPrograms).toHaveBeenLastCalledWith('');
            run.stop();
        }
    );
});

describe('resolveActiveEpgProgramAction', () => {
    const program: EpgProgram = {
        start: '2026-07-05T09:00:00+03:00',
        stop: '2026-07-05T10:50:00+03:00',
        channel: 'sample-tv',
        title: 'Archived show',
        desc: null,
        category: null,
    };

    const catchupChannel: Channel = {
        id: 'channel-1',
        name: 'Sample TV',
        url: 'https://streams.example.com/live.m3u8',
        group: { title: 'News' },
        tvg: {
            id: 'sample-tv',
            name: 'Sample TV',
            url: '',
            logo: '',
            rec: '3',
        },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
        epgParams: '',
    } as Channel;

    it('resolves a catch-up url for a channel with archive support', () => {
        const onUnavailable = jest.fn();

        const action = resolveActiveEpgProgramAction(
            program,
            catchupChannel,
            onUnavailable
        ) as ReturnType<typeof EpgActions.setActivePlaybackUrl>;

        expect(action.type).toBe(EpgActions.setActivePlaybackUrl.type);
        expect(action.playbackUrl).toContain(
            'https://streams.example.com/live.m3u8?utc='
        );
        expect(action.program).toEqual(program);
        expect(onUnavailable).not.toHaveBeenCalled();
    });

    it('notifies and resets when the channel exposes no catch-up window', () => {
        const onUnavailable = jest.fn();

        const action = resolveActiveEpgProgramAction(
            program,
            {
                ...catchupChannel,
                tvg: { ...catchupChannel.tvg, rec: '' },
            } as Channel,
            onUnavailable
        );

        expect(action.type).toBe(EpgActions.resetActiveEpgProgram.type);
        expect(onUnavailable).toHaveBeenCalledTimes(1);
    });

    it('notifies and resets when there is no active channel', () => {
        const onUnavailable = jest.fn();

        const action = resolveActiveEpgProgramAction(
            program,
            undefined,
            onUnavailable
        );

        expect(action.type).toBe(EpgActions.resetActiveEpgProgram.type);
        expect(onUnavailable).toHaveBeenCalledTimes(1);
    });
});
