import { EventEmitter } from 'node:events';
import { createServer } from 'node:net';

const mockHandlers = new Map<string, (...args: unknown[]) => unknown>();
jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(
            (channel: string, handler: (...args: unknown[]) => unknown) => {
                mockHandlers.set(channel, handler);
            }
        ),
    },
}));

import type {
    AudioRelayServer,
    AudioRelayServerDeps,
} from '../services/audio-relay/audio-relay.server';
import {
    AUDIO_RELAY_CLOSE,
    AUDIO_RELAY_OPEN,
    AUDIO_RELAY_SUBTITLES,
    audioRelay,
    listAudioRelayTracks,
    openAudioRelay,
    registerAudioRelayEvents,
} from './audio-relay.events';

const FRE = { index: 0, language: 'fre', title: '' };
const FRE_SOUND = { index: 0, language: 'fre', title: 'VFF' };
const ENG_SOUND = { index: 1, language: 'eng', title: '' };

function fakeRelay(
    opened: { token: string; url: string } | null = {
        token: 'tok',
        url: 'http://127.0.0.1:5000/audio-relay/tok',
    },
    verdict = 'relay'
) {
    return {
        // The listing reads the subtitle tracks only when it read the film.
        inspectDetails: jest.fn().mockResolvedValue({
            verdict,
            durationSeconds: null,
            ...(verdict === 'unknown' ? {} : { subtitles: [FRE] }),
        }),
        // 5-REPRISE-RELAYEE-PISTES-RELUES-F4: nothing kept of the film.
        recall: jest.fn().mockResolvedValue(null),
        remember: jest.fn(),
        open: jest.fn().mockResolvedValue(opened),
        close: jest.fn(),
        forget: jest.fn(),
        closeOwner: jest.fn(),
        shutdown: jest.fn(),
        readSubtitles: jest.fn().mockReturnValue({
            tracks: [FRE],
            cues: [],
            next: 0,
        }),
    };
}

const asServer = (relay: ReturnType<typeof fakeRelay>) =>
    relay as unknown as AudioRelayServer;

describe('openAudioRelay', () => {
    it('opens a relay for an http(s) film, a panel on the home network included', async () => {
        const relay = fakeRelay();

        const result = await openAudioRelay(
            {
                url: 'http://192.168.1.20:8080/movie/u/p/42.mkv',
                userAgent: 'VLC/3.0',
                referer: 'http://192.168.1.20/',
                origin: 7 as never,
            },
            3,
            asServer(relay)
        );

        expect(result).toEqual({
            ok: true,
            token: 'tok',
            url: 'http://127.0.0.1:5000/audio-relay/tok',
            // 3R-TEL-SOUS-TITRES-EMBLEE-F5: the phone's ⚙ names them too.
            subtitleTracks: [FRE],
        });
        expect(relay.open).toHaveBeenCalledWith(
            {
                url: 'http://192.168.1.20:8080/movie/u/p/42.mkv',
                userAgent: 'VLC/3.0',
                referer: 'http://192.168.1.20/',
                origin: null,
            },
            3,
            // C291 b: the text subtitle tracks the listing read.
            { subtitleTracks: [FRE] }
        );
    });

    it.each([
        [2712.5, { durationSeconds: 2712.5 }],
        [0, {}],
        [Number.NaN, {}],
        [null, {}],
    ])(
        'C329 a: gives the length the listing read (%p), the only one of a relay opened before the file loads',
        async (duration, expected) => {
            const relay = fakeRelay();
            relay.inspectDetails.mockResolvedValue({
                verdict: 'relay',
                durationSeconds: duration,
            });

            await expect(
                openAudioRelay(
                    { url: 'http://10.0.0.2/series/u/p/7.mkv' },
                    -1,
                    asServer(relay)
                )
            ).resolves.toEqual({
                ok: true,
                token: 'tok',
                url: 'http://127.0.0.1:5000/audio-relay/tok',
                ...expected,
            });
        }
    );

    it.each([
        ['a file path', 'file:///C:/Windows/win.ini'],
        ['an ffmpeg protocol', 'concat:/a|/b'],
        ['embedded credentials', 'http://user:pass@192.168.1.20/movie.mkv'],
        ['no URL at all', ''],
    ])('refuses %s and starts nothing', async (_label, url) => {
        const relay = fakeRelay();

        await expect(
            openAudioRelay({ url }, 1, asServer(relay))
        ).resolves.toEqual({
            ok: false,
            reason: 'invalid-url',
        });
        expect(relay.open).not.toHaveBeenCalled();
        expect(relay.inspectDetails).not.toHaveBeenCalled();
    });

    it.each(['no-audio', 'unsupported-video'])(
        'opens nothing when the tracks say %s: the film plays as it is, nothing of it kept',
        async (verdict) => {
            const relay = fakeRelay(undefined, verdict);

            await expect(
                openAudioRelay(
                    { url: 'http://10.0.0.2/movie.webm', userAgent: 'VLC/3.0' },
                    1,
                    asServer(relay)
                )
            ).resolves.toEqual({ ok: false, reason: verdict });
            // The listing reads the source with the playlist's headers too.
            expect(relay.inspectDetails).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'http://10.0.0.2/movie.webm',
                    userAgent: 'VLC/3.0',
                })
            );
            expect(relay.open).not.toHaveBeenCalled();
            // Opened again, its provider gone: the listing must hear of it.
            expect(relay.forget).toHaveBeenCalledWith(
                relay.inspectDetails.mock.calls[0][0]
            );
        }
    );

    it('still tries the relay when the tracks could not be read', async () => {
        const relay = fakeRelay(undefined, 'unknown');

        await expect(
            openAudioRelay(
                { url: 'http://10.0.0.2/movie.mkv' },
                1,
                asServer(relay)
            )
        ).resolves.toMatchObject({ ok: true, token: 'tok' });
        expect(relay.open).toHaveBeenCalledTimes(1);
        // Relayed: what its listing kept is for its start.
        expect(relay.forget).not.toHaveBeenCalled();
        // Its subtitle tracks unread: the relay's first request lists them.
        expect(relay.open).toHaveBeenCalledWith(
            expect.objectContaining({ url: 'http://10.0.0.2/movie.mkv' }),
            1,
            { subtitleTracks: null }
        );
    });

    it('5-REPRISE-RELAYEE-PISTES-RELUES-F4: resumes a film from what the PC kept of it, and lists it in every other case', async () => {
        const kept = {
            verdict: 'relay',
            durationSeconds: 2712,
            subtitles: [FRE],
        };
        const film = 'http://10.0.0.2/series/u/p/7.mkv';
        const open = async (
            payload: Parameters<typeof openAudioRelay>[0],
            held: typeof kept | null = kept
        ) => {
            const relay = fakeRelay();
            relay.recall.mockResolvedValue(held);
            const result = await openAudioRelay(payload, 1, asServer(relay));
            return { relay, result };
        };

        const resumed = await open({ url: film, startSeconds: 534 });
        expect(resumed.result).toEqual({
            ok: true,
            token: 'tok',
            url: 'http://127.0.0.1:5000/audio-relay/tok',
            fromKept: true,
            durationSeconds: 2712,
            subtitleTracks: [FRE],
        });
        expect(resumed.relay.inspectDetails).not.toHaveBeenCalled();
        // Kept again, among the last ones.
        expect(resumed.relay.remember).toHaveBeenCalledWith('tok', kept);

        const listed = [
            await open({ url: film }),
            await open({ url: film, startSeconds: 0 }),
            await open({ url: film, startSeconds: 'x' as never }),
            await open({ url: film, startSeconds: 534 }, null),
        ];
        for (const { relay, result } of listed) {
            expect(relay.inspectDetails).toHaveBeenCalledTimes(1);
            expect(result).not.toHaveProperty('fromKept');
            expect(relay.remember).toHaveBeenCalledWith(
                'tok',
                await relay.inspectDetails.mock.results[0].value
            );
        }
        expect(
            listed.map(({ relay }) => relay.recall.mock.calls.length)
        ).toEqual([0, 0, 0, 1]);

        // « Mes fichiers »: its address is another one each time.
        const own = await open({
            url: 'http://127.0.0.1:5000/film.mkv',
            startSeconds: 534,
        });
        expect(own.relay.recall).not.toHaveBeenCalled();
        expect(own.relay.remember).not.toHaveBeenCalled();
    });

    it('opens a channel without listing it, which would take a second place of its account', async () => {
        const relay = fakeRelay();

        await expect(
            openAudioRelay(
                { url: 'http://10.0.0.2/live/u/p/7.ts', live: true },
                1,
                asServer(relay)
            )
        ).resolves.toEqual({
            ok: true,
            token: 'tok',
            url: 'http://127.0.0.1:5000/audio-relay/tok',
        });
        expect(relay.inspectDetails).not.toHaveBeenCalled();
        expect(relay.open).toHaveBeenCalledWith(
            expect.objectContaining({ url: 'http://10.0.0.2/live/u/p/7.ts' }),
            1,
            { live: true }
        );
        expect(relay.open.mock.calls[0][0]).not.toHaveProperty('convertVideo');

        // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: nor one in MPEG-2, converted.
        await openAudioRelay(
            {
                url: 'http://10.0.0.2/live/u/p/8.ts',
                live: true,
                convertVideo: true,
            },
            1,
            asServer(relay)
        );
        expect(relay.inspectDetails).not.toHaveBeenCalled();
        expect(relay.open).toHaveBeenLastCalledWith(
            expect.objectContaining({ convertVideo: true }),
            1,
            { live: true }
        );
    });

    it('says unavailable when this build has no ffmpeg', async () => {
        await expect(
            openAudioRelay(
                { url: 'http://10.0.0.2/movie.mkv' },
                1,
                asServer(fakeRelay(null, 'unknown'))
            )
        ).resolves.toEqual({ ok: false, reason: 'unavailable' });
    });

    it.each([
        ['two sounds: both, for the phone menu', [FRE_SOUND, ENG_SOUND], true],
        ['one sound: nothing to choose', [FRE_SOUND], false],
        ['no sound read', [], false],
        ['the listing unread', undefined, false],
    ])(
        'C416 A: names the sound tracks when there is a choice — %s',
        async (_label, audioTracks, named) => {
            const relay = fakeRelay();
            relay.inspectDetails.mockResolvedValue({
                verdict: 'relay',
                durationSeconds: null,
                ...(audioTracks ? { audioTracks } : {}),
            });

            const result = await openAudioRelay(
                { url: 'http://10.0.0.2/movie/u/p/7.mkv' },
                -1,
                asServer(relay)
            );

            if (named) {
                expect(result).toEqual({
                    ok: true,
                    token: 'tok',
                    url: 'http://127.0.0.1:5000/audio-relay/tok',
                    audioTracks: [FRE_SOUND, ENG_SOUND],
                });
            } else {
                expect(result).not.toHaveProperty('audioTracks');
            }
        }
    );
});

describe('listAudioRelayTracks (C416 A)', () => {
    it("lists a film's sound tracks with the playlist's headers, opening no relay", async () => {
        const relay = fakeRelay();
        relay.inspectDetails.mockResolvedValue({
            verdict: 'relay',
            durationSeconds: 6000,
            audioTracks: [FRE_SOUND, ENG_SOUND],
        });

        await expect(
            listAudioRelayTracks(
                {
                    url: 'http://192.168.1.20:8080/movie/u/p/42.mkv',
                    userAgent: 'VLC/3.0',
                },
                asServer(relay)
            )
        ).resolves.toEqual({ audioTracks: [FRE_SOUND, ENG_SOUND] });
        expect(relay.inspectDetails).toHaveBeenCalledWith({
            url: 'http://192.168.1.20:8080/movie/u/p/42.mkv',
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
        });
        expect(relay.open).not.toHaveBeenCalled();
    });

    it('gives one track as it is: the menu then keeps its one line', async () => {
        const relay = fakeRelay();
        relay.inspectDetails.mockResolvedValue({
            verdict: 'relay',
            durationSeconds: null,
            audioTracks: [FRE_SOUND],
        });

        await expect(
            listAudioRelayTracks(
                { url: 'http://10.0.0.2/movie.mkv' },
                asServer(relay)
            )
        ).resolves.toEqual({ audioTracks: [FRE_SOUND] });
    });

    it.each([
        [
            'two read: both, a copy of the listing',
            [FRE, { index: 2, language: 'eng', title: 'SDH' }],
            {},
        ],
        ['the listing read none: an empty list, ⚙ says there are none', [], {}],
        [
            'only picture ones (3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4): ⚙ says so',
            [],
            { pictureSubtitlesOnly: true },
        ],
    ])(
        "3R-TEL-SOUS-TITRES-EMBLEE-F5: names the film's text subtitles by the same reading — %s",
        async (_label, subtitles, pictures) => {
            const relay = fakeRelay();
            relay.inspectDetails.mockResolvedValue({
                verdict: 'relay',
                durationSeconds: null,
                audioTracks: [FRE_SOUND],
                subtitles,
                ...pictures,
            });

            const answer = await listAudioRelayTracks(
                { url: 'http://10.0.0.2/movie.mkv' },
                asServer(relay)
            );

            expect(answer).toStrictEqual({
                audioTracks: [FRE_SOUND],
                subtitleTracks: subtitles,
                ...pictures,
            });
            expect(answer?.subtitleTracks).not.toBe(subtitles);
            expect(relay.inspectDetails).toHaveBeenCalledTimes(1);
            expect(relay.open).not.toHaveBeenCalled();
        }
    );

    it('3R-TEL-SOUS-TITRES-EMBLEE-F5: says nothing of subtitles the listing did not read', async () => {
        const relay = fakeRelay();
        relay.inspectDetails.mockResolvedValue({
            verdict: 'relay',
            durationSeconds: null,
            audioTracks: [FRE_SOUND],
        });

        const answer = await listAudioRelayTracks(
            { url: 'http://10.0.0.2/movie.mkv' },
            asServer(relay)
        );

        expect(answer).toStrictEqual({ audioTracks: [FRE_SOUND] });
    });

    it('3R-TEL-SOUS-TITRES-EMBLEE-F5: the opening answer gives a copy of them, none read included', async () => {
        const read: unknown[] = [];
        const relay = fakeRelay();
        relay.inspectDetails.mockResolvedValue({
            verdict: 'relay',
            durationSeconds: null,
            subtitles: read,
            // 5-FILM-SON-RETENU: and every sound's codec, for its resume row.
            audioCodecs: ['ac3', 'aac'],
        });

        const result = await openAudioRelay(
            { url: 'http://10.0.0.2/movie.mkv' },
            -1,
            asServer(relay)
        );

        expect(result).toEqual({
            ok: true,
            token: 'tok',
            url: 'http://127.0.0.1:5000/audio-relay/tok',
            audioCodecs: ['ac3', 'aac'],
            subtitleTracks: [],
        });
        expect(
            (result as { subtitleTracks?: unknown }).subtitleTracks
        ).not.toBe(read);

        // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: told to the page and to
        // the relay, whose every read says it to the player.
        relay.inspectDetails.mockResolvedValue({
            verdict: 'relay',
            durationSeconds: null,
            subtitles: [],
            pictureSubtitlesOnly: true,
        });
        await expect(
            openAudioRelay(
                { url: 'http://10.0.0.2/movie.mkv' },
                -1,
                asServer(relay)
            )
        ).resolves.toMatchObject({
            subtitleTracks: [],
            pictureSubtitlesOnly: true,
        });
        expect(relay.open).toHaveBeenLastCalledWith(expect.anything(), -1, {
            subtitleTracks: [],
            pictureSubtitlesOnly: true,
        });
    });

    it('is null when the film could not be read: the phone asks again later', async () => {
        await expect(
            listAudioRelayTracks(
                { url: 'http://10.0.0.2/movie.mkv' },
                asServer(fakeRelay(undefined, 'unknown'))
            )
        ).resolves.toBeNull();
    });

    it.each([
        ['a file path', 'file:///C:/Windows/win.ini'],
        ['embedded credentials', 'http://user:pass@192.168.1.20/movie.mkv'],
        ['no URL at all', ''],
    ])('refuses %s and reads nothing', async (_label, url) => {
        const relay = fakeRelay();

        await expect(
            listAudioRelayTracks({ url }, asServer(relay))
        ).resolves.toBeNull();
        expect(relay.inspectDetails).not.toHaveBeenCalled();
    });
});

describe('registerAudioRelayEvents', () => {
    it('closes on request, and closes everything a page left when it is destroyed', async () => {
        const relay = fakeRelay();
        registerAudioRelayEvents(asServer(relay));
        const sender = Object.assign(new EventEmitter(), { id: 12 });
        const event = { sender };

        await mockHandlers.get(AUDIO_RELAY_OPEN)?.(event, {
            url: 'http://10.0.0.2/movie.mkv',
        });
        await mockHandlers.get(AUDIO_RELAY_OPEN)?.(event, {
            url: 'http://10.0.0.2/movie2.mkv',
        });
        expect(relay.open).toHaveBeenLastCalledWith(
            expect.objectContaining({ url: 'http://10.0.0.2/movie2.mkv' }),
            12,
            { subtitleTracks: [FRE] }
        );
        // One watcher per page, however many films it opened.
        expect(sender.listenerCount('destroyed')).toBe(1);

        // DEFAUT-REPLAY-SON-AC3-F7: the page hears when its ffmpeg is over.
        const over = Promise.resolve();
        relay.close.mockReturnValue(over);
        const closes = mockHandlers.get(AUDIO_RELAY_CLOSE);
        expect(closes?.(event, 'tok')).toBe(over);
        closes?.(event, { not: 'a token' });
        expect(relay.close).toHaveBeenCalledTimes(1);
        expect(relay.close).toHaveBeenCalledWith('tok');

        sender.emit('destroyed');
        expect(relay.closeOwner).toHaveBeenCalledWith(12);
    });

    it('C291 b: reads the lines since `after` for the asking page only; anything but a token gives null', async () => {
        const relay = fakeRelay();
        registerAudioRelayEvents(asServer(relay));
        const event = { sender: Object.assign(new EventEmitter(), { id: 12 }) };
        const read = mockHandlers.get(AUDIO_RELAY_SUBTITLES);

        await expect(Promise.resolve(read?.(event, 'tok', 4))).resolves.toEqual(
            {
                tracks: [FRE],
                cues: [],
                next: 0,
            }
        );
        // The owner is the asking page, never a value it sends.
        expect(relay.readSubtitles).toHaveBeenLastCalledWith('tok', 12, 4);
        read?.(event, 'tok', '4');
        expect(relay.readSubtitles).toHaveBeenLastCalledWith('tok', 12, 0);
        expect(read?.(event, { not: 'a token' }, 0)).toBeNull();
        expect(relay.readSubtitles).toHaveBeenCalledTimes(2);
        // Reading opens nothing: no watcher for a page that only reads.
        expect(event.sender.listenerCount('destroyed')).toBe(0);
    });

    it("the player's relay writes every sound track and the film's subtitles, keeps what it converted, and never takes a cut film's place back by itself (the TV's, built in cast.events, sets none of them)", () => {
        const deps = (audioRelay as unknown as { deps: AudioRelayServerDeps })
            .deps;
        expect(deps.everyAudioTrack).toBe(true);
        expect(deps.filmSubtitles).toBe(true);
        expect(deps.keepConverted).toBe(true);
        expect(deps.endsWhenCut).toBe(true);
        // 5-REPRISE-RELAYEE-PISTES-RELUES-F4: both, or a resume lists again.
        expect(deps.sources).toBeDefined();
        expect(deps.films).toBeDefined();
    });

    it("3R-SAUT-BLOQUE-RELAIS-F4: the player's relay asks the source's server, for real", async () => {
        const deps = (audioRelay as unknown as { deps: AudioRelayServerDeps })
            .deps;
        const proxy = process.env['http_proxy'];
        delete process.env['http_proxy'];
        try {
            // A port that was just let go: nothing listens there.
            const server = createServer();
            const port = await new Promise<number>((resolve) =>
                server.listen(0, '127.0.0.1', () => {
                    const address = server.address();
                    resolve(
                        typeof address === 'object' && address
                            ? address.port
                            : 0
                    );
                })
            );
            await new Promise<void>((resolve) => server.close(() => resolve()));
            await expect(
                deps.reach?.(`http://127.0.0.1:${port}/movie/u/p/1.mkv`)
            ).resolves.toBe('never');
        } finally {
            if (proxy !== undefined) process.env['http_proxy'] = proxy;
        }
    });
});
