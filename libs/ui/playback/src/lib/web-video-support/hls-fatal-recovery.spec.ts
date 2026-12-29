import Hls, {
    ErrorDetails,
    ErrorTypes,
    type LevelUpdatedData,
    type Loader,
    type LoaderCallbacks,
    type LoaderConfiguration,
    LoadStats,
    type PlaylistLoaderContext,
} from 'hls.js';
import {
    decideHlsFatalRecovery,
    hlsReloadDelayMs,
    LIVE_MAX_NETWORK_ATTEMPTS,
    MEDIA_RECOVERED_AFTER_PLAYED_S,
    REFUSED_SOURCE_MAX_ATTEMPTS,
    VOD_MAX_NETWORK_ATTEMPTS,
} from './hls-fatal-decision';
import {
    HlsFatalRecovery,
    type HlsRecoveryEngine,
    msAhead,
    secondsPlayed,
    SILENT_CAME_BACK_MS,
} from './hls-fatal-recovery';
import { HlsListAgain } from './hls-list-again';
import { PausedCut } from './paused-cut';
import type { AskPlaceBeforeRestart } from './place-before-restart';

/** An element's `played` or `buffered`: its ranges, in seconds. */
function played(...ranges: Array<readonly [number, number]>): TimeRanges {
    return {
        length: ranges.length,
        start: (i: number) => ranges[i][0],
        end: (i: number) => ranges[i][1],
    };
}

const base = {
    httpStatus: undefined,
    isLive: true,
    played: true,
    networkAttempts: 0,
    recentMediaRecoveries: 0,
};

describe('decideHlsFatalRecovery', () => {
    it('reloads a live channel at once when a segment left the window (404)', () => {
        expect(
            decideHlsFatalRecovery({
                ...base,
                type: ErrorTypes.NETWORK_ERROR,
                details: ErrorDetails.FRAG_LOAD_ERROR,
                httpStatus: 404,
            })
        ).toEqual({ kind: 'reload', delayMs: 0 });
    });

    it('reloads a live channel whose playlist token expired (403)', () => {
        expect(
            decideHlsFatalRecovery({
                ...base,
                type: ErrorTypes.NETWORK_ERROR,
                details: ErrorDetails.LEVEL_LOAD_ERROR,
                httpStatus: 403,
                networkAttempts: 2,
            })
        ).toEqual({ kind: 'reload', delayMs: 2_000 });
    });

    it('leaves a failure before the first segment to the panel, as before', () => {
        for (const details of [
            ErrorDetails.MANIFEST_LOAD_ERROR,
            ErrorDetails.LEVEL_LOAD_ERROR,
            ErrorDetails.FRAG_LOAD_ERROR,
        ]) {
            expect(
                decideHlsFatalRecovery({
                    ...base,
                    played: false,
                    type: ErrorTypes.NETWORK_ERROR,
                    details,
                    httpStatus: 404,
                })
            ).toEqual({ kind: 'give-up' });
        }
    });

    it('stops after 30 reloads of a live channel, 6 of a film', () => {
        const network = {
            ...base,
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.FRAG_LOAD_ERROR,
        };
        expect(
            decideHlsFatalRecovery({
                ...network,
                networkAttempts: LIVE_MAX_NETWORK_ATTEMPTS - 1,
            }).kind
        ).toBe('reload');
        expect(
            decideHlsFatalRecovery({
                ...network,
                networkAttempts: LIVE_MAX_NETWORK_ATTEMPTS,
            })
        ).toEqual({ kind: 'give-up' });
        expect(
            decideHlsFatalRecovery({
                ...network,
                isLive: false,
                networkAttempts: VOD_MAX_NETWORK_ATTEMPTS,
            })
        ).toEqual({ kind: 'give-up' });
    });

    it('stops sooner when the source itself refuses the playing channel', () => {
        const refused = {
            ...base,
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.MANIFEST_LOAD_ERROR,
            httpStatus: 403,
        };
        expect(
            decideHlsFatalRecovery({
                ...refused,
                networkAttempts: REFUSED_SOURCE_MAX_ATTEMPTS - 1,
            }).kind
        ).toBe('reload');
        expect(
            decideHlsFatalRecovery({
                ...refused,
                networkAttempts: REFUSED_SOURCE_MAX_ATTEMPTS,
            })
        ).toEqual({ kind: 'give-up' });
    });

    it('waits longer for a saturated provider', () => {
        expect(
            decideHlsFatalRecovery({
                ...base,
                type: ErrorTypes.NETWORK_ERROR,
                details: ErrorDetails.MANIFEST_LOAD_ERROR,
                httpStatus: 512,
            })
        ).toEqual({ kind: 'reload', delayMs: 3_000 });
        expect(hlsReloadDelayMs(1, false)).toBe(0);
        expect(hlsReloadDelayMs(5, false)).toBe(4_000);
        expect(hlsReloadDelayMs(20, false)).toBe(8_000);
        expect(hlsReloadDelayMs(20, true)).toBe(15_000);
    });

    it('recovers a media error, swaps the audio codec on the second, gives up on the fourth', () => {
        const media = {
            ...base,
            type: ErrorTypes.MEDIA_ERROR,
            details: ErrorDetails.BUFFER_APPEND_ERROR,
        };
        expect(decideHlsFatalRecovery(media)).toEqual({
            kind: 'recover-media',
            swapAudioCodec: false,
        });
        expect(
            decideHlsFatalRecovery({ ...media, recentMediaRecoveries: 1 })
        ).toEqual({ kind: 'recover-media', swapAudioCodec: true });
        expect(
            decideHlsFatalRecovery({ ...media, recentMediaRecoveries: 3 })
        ).toEqual({ kind: 'give-up' });
    });

    it('never retries a codec or a key the browser lacks', () => {
        for (const details of [
            ErrorDetails.BUFFER_ADD_CODEC_ERROR,
            ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR,
            ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR,
            ErrorDetails.FRAG_DECRYPT_ERROR,
            ErrorDetails.KEY_LOAD_ERROR,
        ]) {
            expect(
                decideHlsFatalRecovery({
                    ...base,
                    type: ErrorTypes.MEDIA_ERROR,
                    details,
                })
            ).toEqual({ kind: 'give-up' });
        }
        expect(
            decideHlsFatalRecovery({
                ...base,
                type: ErrorTypes.KEY_SYSTEM_ERROR,
                details: ErrorDetails.KEY_SYSTEM_NO_KEYS,
            })
        ).toEqual({ kind: 'give-up' });
    });
});

/** The answer read, and what it leads to done. */
async function settle(): Promise<void> {
    for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

class FakeHls {
    readonly handlers = new Map<string, Array<() => void>>();
    readonly on = jest.fn((event: string, handler: () => void) => {
        this.handlers.set(event, [
            ...(this.handlers.get(event) ?? []),
            handler,
        ]);
    });
    readonly off = jest.fn((event: string, handler: () => void) => {
        this.handlers.set(
            event,
            (this.handlers.get(event) ?? []).filter((h) => h !== handler)
        );
    });
    readonly loadSource = jest.fn();
    readonly startLoad = jest.fn();
    readonly stopLoad = jest.fn();
    readonly recoverMediaError = jest.fn();
    readonly swapAudioCodec = jest.fn();
    media: Partial<
        Pick<
            HTMLMediaElement,
            'currentTime' | 'played' | 'buffered' | 'playbackRate'
        >
    > | null = { currentTime: 0 };

    emit(event: string): void {
        for (const handler of this.handlers.get(event) ?? []) handler();
    }
}

describe('HlsFatalRecovery', () => {
    const fragLost = {
        type: ErrorTypes.NETWORK_ERROR,
        details: ErrorDetails.FRAG_LOAD_ERROR,
        fatal: true,
        response: { url: 'http://provider.test/seg-1.ts', code: 404, text: '' },
    };
    /** DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE: what its host says of a
     * channel that receives nothing any more. */
    const nothing = {
        type: ErrorTypes.NETWORK_ERROR,
        details: ErrorDetails.FRAG_LOAD_TIMEOUT,
        fatal: true,
        error: new Error('Nothing received'),
    };

    function setup(
        isLive = true,
        askPlace?: AskPlaceBeforeRestart,
        pausedCut?: PausedCut
    ) {
        const hls = new FakeHls();
        const askSource = jest.fn();
        const timers: Array<{ callback: () => void; delayMs: number }> = [];
        const play = jest.fn();
        const onReconnecting = jest.fn();
        let now = 0;
        const recovery = new HlsFatalRecovery(
            hls as unknown as HlsRecoveryEngine,
            {
                url: 'http://provider.test/live/u/p/1.m3u8',
                isLive: () => isLive,
                play,
                onReconnecting,
                askPlace,
                pausedCut,
                list: isLive ? { askSource } : undefined,
                now: () => now,
                setTimer: (callback, delayMs) => {
                    const timer = { callback, delayMs };
                    timers.push(timer);
                    return timer;
                },
                clearTimer: (handle) => {
                    const index = timers.indexOf(
                        handle as (typeof timers)[number]
                    );
                    if (index >= 0) timers.splice(index, 1);
                },
            }
        );
        const runTimers = () => {
            for (const timer of timers.splice(0)) timer.callback();
        };
        return {
            hls,
            recovery,
            play,
            onReconnecting,
            askSource,
            timers,
            runTimers,
            advance: (ms: number) => (now += ms),
        };
    }

    it('reloads a playing live channel from its source and plays again', () => {
        const { hls, recovery, play, runTimers } = setup();
        hls.emit(Hls.Events.FRAG_BUFFERED);

        expect(recovery.handle(fragLost)).toBe(true);
        runTimers();

        expect(hls.loadSource).toHaveBeenCalledWith(
            'http://provider.test/live/u/p/1.m3u8'
        );
        expect(play).toHaveBeenCalledTimes(1);
    });

    it('restarts a film where it stopped instead of reloading it', () => {
        const { hls, recovery, runTimers } = setup(false);
        hls.emit(Hls.Events.FRAG_BUFFERED);
        hls.media = { currentTime: 1234.5 };

        expect(recovery.handle(fragLost)).toBe(true);
        runTimers();

        expect(hls.startLoad).toHaveBeenCalledWith(1234.5);
        expect(hls.loadSource).not.toHaveBeenCalled();
    });

    // 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8: a second stream cuts the
    // first (measured on 22 Dec 2026 at 21:52).
    describe('the place asked before the stream loads again', () => {
        function cutStream(ask: jest.Mock, isLive = true, silent = false) {
            const test = setup(isLive, ask);
            const fail = jest.fn();
            test.hls.emit(Hls.Events.FRAG_BUFFERED);
            expect(
                silent
                    ? test.recovery.handleSilence(nothing, fail)
                    : test.recovery.handle(fragLost, fail)
            ).toBe(true);
            const loads = () =>
                test.hls.loadSource.mock.calls.length +
                test.hls.startLoad.mock.calls.length;
            return { ...test, fail, loads };
        }

        it.each([
            ['a channel', 'free', true],
            ['a channel', 'unknown', true],
            ['a film', 'free', false],
        ])(
            'loads %s once the account answered « %s »',
            async (_what, place, isLive) => {
                const ask = jest.fn().mockResolvedValue(place);
                const test = cutStream(ask, isLive);
                test.runTimers();
                expect(ask).toHaveBeenCalledTimes(1);
                expect(test.loads()).toBe(0);
                await settle();
                expect(test.loads()).toBe(1);
                expect(test.fail).not.toHaveBeenCalled();
            }
        );

        it.each([
            ['a channel', true, false],
            ['a silent channel', true, true],
            ['a film', false, false],
        ])(
            'loads nothing of %s over somebody else, and fails once',
            async (_what, isLive, silent) => {
                const ask = jest.fn().mockResolvedValue('full');
                const test = cutStream(ask, isLive, silent);
                test.runTimers();
                await settle();
                expect(test.fail).toHaveBeenCalledTimes(1);

                expect(test.recovery.handle(fragLost, test.fail)).toBe(true);
                test.runTimers();
                await settle();
                expect(ask).toHaveBeenCalledTimes(1);
                expect(test.loads()).toBe(0);
                expect(test.fail).toHaveBeenCalledTimes(1);
            }
        );

        it.each([
            ['a channel', true, LIVE_MAX_NETWORK_ATTEMPTS],
            ['a film', false, VOD_MAX_NETWORK_ATTEMPTS],
        ])(
            'waits longer and longer for %s while the account does not answer, then fails',
            async (_what, isLive, tries) => {
                const ask = jest.fn().mockResolvedValue('unreachable');
                const test = cutStream(ask, isLive);
                const delays: number[] = [];
                while (test.timers.length > 0 && delays.length < 99) {
                    delays.push(test.timers[0].delayMs);
                    test.runTimers();
                    await settle();
                }
                expect(delays).toEqual(
                    Array.from({ length: tries }, (_, i) =>
                        hlsReloadDelayMs(i + 1, false)
                    )
                );
                expect(test.loads()).toBe(0);
                expect(test.fail).toHaveBeenCalledTimes(1);
            }
        );

        it('takes what hls.js says during the question in charge', async () => {
            const test = cutStream(jest.fn().mockResolvedValue('free'));
            test.runTimers();
            expect(test.recovery.inCharge).toBe(true);
            expect(test.recovery.handle(fragLost, test.fail)).toBe(true);
            expect(test.timers).toHaveLength(0);
            await settle();
            expect(test.loads()).toBe(1);
            expect(test.recovery.inCharge).toBe(false);
        });

        it.each(['free', 'full', 'unreachable'])(
            'does nothing of « %s » once another stream plays',
            async (place) => {
                const test = cutStream(jest.fn().mockResolvedValue(place));
                test.runTimers();
                test.recovery.dispose();
                await settle();
                expect(test.loads()).toBe(0);
                expect(test.fail).not.toHaveBeenCalled();
                expect(test.timers).toHaveLength(0);
            }
        );

        it('asks nothing to recover the media, which opens nothing', () => {
            const ask = jest.fn().mockResolvedValue('full');
            const { hls, recovery } = setup(true, ask);
            hls.emit(Hls.Events.FRAG_BUFFERED);
            recovery.handle({
                type: ErrorTypes.MEDIA_ERROR,
                details: ErrorDetails.BUFFER_APPEND_ERROR,
                fatal: true,
            });
            expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
            expect(ask).not.toHaveBeenCalled();
        });
    });

    it('lets the panel show a failure before anything played', () => {
        const { recovery } = setup();
        expect(recovery.handle(fragLost)).toBe(false);
    });

    // 3R-HLS-MORCEAU-REFUSE-ATTENTE-31S-F4: 31 s of black picture, and no end
    // to it when the live playlist moved on.
    describe('a segment refused before anything played', () => {
        /** Refused at each of hls.js's own tries; the time (ms) it is given
         * up at, if it is. */
        function givenUpAt(
            code: number,
            test = setup(),
            errorAction?: {
                action: number;
                flags: number;
                nextAutoLevel?: number;
            }
        ): number | undefined {
            let at = 0;
            for (const time of [0, 1_000, 3_000, 7_000, 15_000, 23_000]) {
                test.advance(time - at);
                at = time;
                const refused = {
                    ...fragLost,
                    fatal: false,
                    response: { ...fragLost.response, code },
                    errorAction,
                };
                expect(test.recovery.handle(refused)).toBe(false);
                expect(test.hls.stopLoad).toHaveBeenCalledTimes(
                    refused.fatal ? 1 : 0
                );
                if (refused.fatal) return time;
            }
            return undefined;
        }

        it.each([401, 403, 410])(
            'goes to the panel after about 3 s, like a refused playlist (%s)',
            (code) => {
                expect(givenUpAt(code)).toBe(3_000);
                expect(givenUpAt(code, setup(false))).toBe(3_000);
            }
        );

        it('has the time to be written when it is missing (404)', () => {
            expect(givenUpAt(404)).toBe(15_000);
        });

        it.each([408, 425, 429, 500, 503, 0])(
            'stays with hls.js when the answer may change (%s)',
            (code) => {
                expect(givenUpAt(code)).toBeUndefined();
            }
        );

        it('stays with hls.js while another quality is asked, or once a segment played', () => {
            expect(
                givenUpAt(403, setup(), {
                    action: 2,
                    flags: 0,
                    nextAutoLevel: 0,
                })
            ).toBeUndefined();
            const playing = setup();
            playing.hls.emit(Hls.Events.FRAG_BUFFERED);
            expect(givenUpAt(403, playing)).toBeUndefined();
        });
    });

    it.each([
        [
            'only until a segment plays again',
            [],
            0,
            (recovery: HlsFatalRecovery) => recovery.handle(fragLost),
        ],
        // A piece, then silence again, is not a channel that came back.
        [
            'of a silent channel until a segment comes ten seconds after its reload',
            [SILENT_CAME_BACK_MS - 1],
            SILENT_CAME_BACK_MS,
            (recovery: HlsFatalRecovery) =>
                recovery.handleSilence(nothing, () => undefined),
        ],
    ])('counts reloads %s', (_what, tooSoon, cameBackMs, lost) => {
        const { hls, recovery, timers, runTimers, advance } = setup();
        hls.emit(Hls.Events.FRAG_BUFFERED);
        for (let i = 0; i < LIVE_MAX_NETWORK_ATTEMPTS; i++) {
            expect(lost(recovery)).toBe(true);
            advance(timers[0].delayMs);
            runTimers();
            for (const ms of tooSoon) {
                advance(ms);
                hls.emit(Hls.Events.FRAG_BUFFERED);
            }
        }
        expect(lost(recovery)).toBe(false);

        advance(cameBackMs);
        hls.emit(Hls.Events.FRAG_BUFFERED);
        // Back: cut from now on, any piece counts again.
        for (let i = 0; i < 2; i++) {
            expect(recovery.handle(fragLost)).toBe(true);
            expect(timers[0].delayMs).toBe(0);
            runTimers();
            hls.emit(Hls.Events.FRAG_BUFFERED);
        }
    });

    it('takes a second fatal in charge while a reload waits, without a second timer', () => {
        const { hls, recovery, timers } = setup();
        hls.emit(Hls.Events.FRAG_BUFFERED);
        expect(recovery.inCharge).toBe(false);
        recovery.handle({
            ...fragLost,
            response: { ...fragLost.response, code: 512 },
        });
        expect(recovery.inCharge).toBe(true);
        expect(recovery.handle(fragLost)).toBe(true);
        expect(timers).toHaveLength(1);
        expect(timers[0].delayMs).toBe(3_000);
    });

    // 3R-HLS-SHAKA-PETITES-MAJ-F5: since 1.7.5 hls.js reports a fatal stall
    // once; swallowed while the reload waited, the film stayed frozen.
    describe('a fatal stall while a reload waits', () => {
        const stalled = {
            type: ErrorTypes.MEDIA_ERROR,
            details: ErrorDetails.BUFFER_STALLED_ERROR,
            fatal: true,
        };

        function waitingReload(isLive: boolean) {
            const test = setup(isLive);
            test.hls.emit(Hls.Events.FRAG_BUFFERED);
            test.hls.media = { currentTime: 1234.5 };
            // Recovering re-creates the MediaSource: the place is lost.
            test.hls.recoverMediaError.mockImplementation(() => {
                test.hls.media = { currentTime: 0 };
            });
            expect(test.recovery.handle(fragLost)).toBe(true);
            return test;
        }

        it('recovers the picture of a film, then restarts it at its place', () => {
            const { hls, recovery, runTimers } = waitingReload(false);

            expect(recovery.handle(stalled)).toBe(true);
            expect(hls.recoverMediaError).not.toHaveBeenCalled();
            runTimers();

            expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
            expect(hls.startLoad).toHaveBeenCalledTimes(1);
            expect(hls.startLoad).toHaveBeenCalledWith(1234.5);
            expect(
                hls.recoverMediaError.mock.invocationCallOrder[0]
            ).toBeLessThan(hls.startLoad.mock.invocationCallOrder[0]);
        });

        it('forgets it once that reload is done', () => {
            const { hls, recovery, runTimers } = waitingReload(false);
            recovery.handle(stalled);
            runTimers();

            recovery.handle(fragLost);
            runTimers();

            expect(hls.startLoad).toHaveBeenCalledTimes(2);
            expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
        });

        it('counts it among the recoveries that end in the panel', () => {
            const { recovery, runTimers } = waitingReload(false);
            recovery.handle(stalled);
            runTimers();

            expect(recovery.handle(stalled)).toBe(true);
            expect(recovery.handle(stalled)).toBe(true);
            expect(recovery.handle(stalled)).toBe(false);
        });

        it('leaves a live channel to its source, loaded anew', () => {
            const { hls, recovery, runTimers } = waitingReload(true);
            recovery.handle(stalled);
            runTimers();

            expect(hls.loadSource).toHaveBeenCalledTimes(1);
            expect(hls.recoverMediaError).not.toHaveBeenCalled();
        });

        it('never recovers a codec the browser lacks', () => {
            const { hls, recovery, runTimers } = waitingReload(false);
            recovery.handle({
                ...stalled,
                details: ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR,
            });
            runTimers();

            expect(hls.startLoad).toHaveBeenCalledWith(1234.5);
            expect(hls.recoverMediaError).not.toHaveBeenCalled();
        });
    });

    it('recovers media errors, then gives up past three in thirty seconds', () => {
        const { hls, recovery, advance } = setup();
        const decode = {
            type: ErrorTypes.MEDIA_ERROR,
            details: ErrorDetails.BUFFER_APPEND_ERROR,
            fatal: true,
        };
        expect(recovery.handle(decode)).toBe(true);
        expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
        expect(hls.swapAudioCodec).not.toHaveBeenCalled();
        expect(recovery.handle(decode)).toBe(true);
        expect(hls.swapAudioCodec).toHaveBeenCalledTimes(1);
        expect(recovery.handle(decode)).toBe(true);
        expect(recovery.handle(decode)).toBe(false);

        advance(30_000);
        hls.media = { currentTime: 25, played: played([0, 25]) };
        expect(recovery.handle(decode)).toBe(true);
        expect(hls.recoverMediaError).toHaveBeenCalledTimes(4);
    });

    // 3R-HLS-REPRISE-IMAGE-SANS-FIN-F5 (Hugo, 19 Dec 2026 at 21:35: « faudrait
    // corrige les 2 defauts que tu as vu »): a provider slow enough to take
    // 12 s to bring the media back never reached three recoveries in 30 s.
    describe('a picture frozen at the same place, its media slow to come back', () => {
        const stalled = {
            type: ErrorTypes.MEDIA_ERROR,
            details: ErrorDetails.BUFFER_STALLED_ERROR,
            fatal: true,
        };

        /** Freezes again and again, `ranges` played in between; how many
         * recoveries before the panel, `most` at most. */
        function freezes(
            isLive: boolean,
            ranges: ReadonlyArray<readonly [number, number]>,
            most = 50
        ): number {
            const { hls, recovery, advance } = setup(isLive);
            hls.emit(Hls.Events.FRAG_BUFFERED);
            let recoveries = 0;
            while (recoveries < most && recovery.handle(stalled)) {
                recoveries++;
                advance(12_000);
                hls.emit(Hls.Events.FRAG_BUFFERED);
                hls.media = { currentTime: 1234.5, played: played(...ranges) };
            }
            expect(hls.recoverMediaError).toHaveBeenCalledTimes(recoveries);
            return recoveries;
        }

        it.each([
            ['film', false],
            ['live channel', true],
        ])(
            'leaves a %s that never plays again to the panel after three recoveries, however long they take',
            (_kind, isLive) => {
                expect(freezes(isLive, [])).toBe(3);
            }
        );

        it('a few pictures between two freezes, or the seeks that nudge it, are not playing again', () => {
            const almost = MEDIA_RECOVERED_AFTER_PLAYED_S - 0.1;
            expect(freezes(false, [[1234, 1234 + almost]])).toBe(3);
            expect(
                freezes(false, [
                    [1234.5, 1234.5],
                    [1234.6, 1234.6],
                    [1234.8, 1234.8],
                ])
            ).toBe(3);
        });

        it('goes on with one that plays again each time', () => {
            expect(
                freezes(false, [[1234, 1234 + MEDIA_RECOVERED_AFTER_PLAYED_S]])
            ).toBe(50);
        });
    });

    // DEFAUT-CHAINE-REFUSEE-RECHARGEE-TROP-TOT-F3 (TF1, 28 Dec 2026): 20 s of
    // picture thrown away, for a list its source gave at the first try.
    describe('the list of a channel refused, its picture going on', () => {
        const listLost = {
            ...fragLost,
            details: ErrorDetails.LEVEL_LOAD_ERROR,
        };

        interface Channel {
            speed?: number;
            code?: number;
            ask?: AskPlaceBeforeRestart;
            pausedCut?: PausedCut;
        }

        /** It holds `seconds` more to show. */
        function channel(seconds: number, options: Channel = {}) {
            const { speed = 1, code = 403, ask, pausedCut } = options;
            const test = setup(true, ask, pausedCut);
            const media = {
                currentTime: 100,
                playbackRate: speed,
                buffered: played([60, 100 + seconds]),
            };
            test.hls.media = media;
            test.hls.emit(Hls.Events.FRAG_BUFFERED);
            const fail = jest.fn();
            const says = (details: ErrorDetails, fatal: boolean) =>
                test.recovery.handle(
                    {
                        type: ErrorTypes.NETWORK_ERROR,
                        details,
                        fatal,
                        response: { url: '', code, text: '' },
                    },
                    fail
                );
            return {
                ...test,
                media,
                fail,
                /** hls.js gave up on it, and stopped. */
                refused: (details = ErrorDetails.LEVEL_LOAD_ERROR) =>
                    expect(says(details, true)).toBe(true),
                /** Asked again, refused at once: hls.js would try again. */
                refusedAgain: () =>
                    expect(says(ErrorDetails.LEVEL_LOAD_ERROR, false)).toBe(
                        true
                    ),
                /** The picture goes on until what waits is done; how long. */
                next: async (): Promise<number> => {
                    expect(test.timers).toHaveLength(1);
                    const [{ delayMs }] = test.timers;
                    media.currentTime += (delayMs * speed) / 1_000;
                    test.runTimers();
                    await settle();
                    return delayMs;
                },
            };
        }

        it('asks the source for its list alone, and lets the picture go on', async () => {
            const test = channel(20);
            test.refused();
            expect(await test.next()).toBe(0);

            expect(test.askSource).toHaveBeenCalledTimes(1);
            expect(test.hls.startLoad.mock.calls).toEqual([[100]]);
            expect(test.askSource.mock.invocationCallOrder[0]).toBeLessThan(
                test.hls.startLoad.mock.invocationCallOrder[0]
            );
            expect(test.recovery.inCharge).toBe(true);
            test.hls.emit(Hls.Events.LEVEL_UPDATED);
            expect(test.recovery.inCharge).toBe(false);
            expect(test.timers).toHaveLength(0);
            expect(test.hls.loadSource).not.toHaveBeenCalled();
            expect(test.onReconnecting).not.toHaveBeenCalled();

            // Its pieces came again: refused later, it is asked at once.
            test.hls.emit(Hls.Events.FRAG_BUFFERED);
            test.refused();
            expect(await test.next()).toBe(0);
        });

        it.each([
            ['', 8, 1, 403, [0, 1_000, 2_000, 3_000, 1_000]],
            [' twice as fast', 8, 2, 403, [0, 1_000, 2_000]],
            [' from a saturated provider', 8, 1, 503, [3_000, 4_000]],
            // What a reload always waited for, not that much more.
            [' almost over, from the same', 2.5, 1, 503, [3_000]],
        ])(
            'asks for it again and again, then loads the channel in the last second of a picture%s',
            async (_what, seconds, speed, code, delays) => {
                const test = channel(seconds, { speed, code });
                const waited: number[] = [];
                test.refused();
                while (test.timers.length > 0) {
                    expect(test.hls.loadSource).not.toHaveBeenCalled();
                    expect(test.onReconnecting).not.toHaveBeenCalled();
                    waited.push(await test.next());
                    if (test.recovery.inCharge) test.refusedAgain();
                }

                expect(waited).toEqual(delays);
                const asked = delays.length - 1;
                expect(test.askSource).toHaveBeenCalledTimes(asked);
                expect(test.hls.startLoad).toHaveBeenCalledTimes(asked);
                expect(test.hls.stopLoad).toHaveBeenCalledTimes(asked);
                expect(test.hls.loadSource).toHaveBeenCalledTimes(1);
                expect(test.play).toHaveBeenCalledTimes(1);
                expect(test.onReconnecting).toHaveBeenCalledTimes(1);
                expect(test.fail).not.toHaveBeenCalled();
            }
        );

        it('never lets a list that does not answer use the picture up', async () => {
            const test = channel(20);
            test.refused(ErrorDetails.LEVEL_LOAD_TIMEOUT);
            await test.next();
            expect(await test.next()).toBe(19_000);

            expect(test.hls.stopLoad).toHaveBeenCalledTimes(1);
            expect(test.hls.loadSource).toHaveBeenCalledTimes(1);
            expect(test.onReconnecting).toHaveBeenCalledTimes(1);
        });

        it('loads the channel at once when the picture itself breaks', async () => {
            const test = channel(20);
            test.refused();
            await test.next();
            test.refusedAgain();
            expect(
                test.recovery.handle({
                    type: ErrorTypes.MEDIA_ERROR,
                    details: ErrorDetails.BUFFER_STALLED_ERROR,
                    fatal: true,
                })
            ).toBe(true);
            await settle();

            expect(test.timers).toHaveLength(0);
            expect(test.hls.loadSource).toHaveBeenCalledTimes(1);
            expect(test.hls.recoverMediaError).not.toHaveBeenCalled();
        });

        it('waits longer when he goes back in what it holds', async () => {
            const test = channel(3);
            test.refused();
            for (const delay of [0, 1_000]) {
                expect(await test.next()).toBe(delay);
                test.refusedAgain();
            }
            test.media.currentTime = 70;
            expect(await test.next()).toBe(1_000);

            expect(test.hls.loadSource).not.toHaveBeenCalled();
            expect(test.timers[0].delayMs).toBe(3_000);
        });

        it.each([
            ['somebody took', 'full', 1, []],
            ['the account does not tell of', 'unreachable', 0, [1_000]],
        ])(
            'asks for nothing at a place %s',
            async (_what, answer, failures, waits) => {
                const ask = jest.fn().mockResolvedValue(answer);
                const test = channel(20, { ask });
                test.refused();
                await test.next();

                expect(ask).toHaveBeenCalledTimes(1);
                expect(test.hls.startLoad).not.toHaveBeenCalled();
                expect(test.fail).toHaveBeenCalledTimes(failures);
                expect(test.timers.map(({ delayMs }) => delayMs)).toEqual(
                    waits
                );
            }
        );

        /** A channel he can pause; `plays`: « Lecture ». */
        function pausable() {
            const video = document.createElement('video');
            const ask = jest.fn().mockResolvedValue('free');
            let paused = false;
            const pausedCut = new PausedCut({
                paused: () => paused,
                video: () => video,
            });
            return {
                ...channel(20, { ask, pausedCut }),
                ask,
                pauses: () => (paused = true),
                plays: () => {
                    paused = false;
                    video.dispatchEvent(new Event('play'));
                },
            };
        }
        type Pausable = ReturnType<typeof pausable>;

        it.each([
            [
                'cut in pause',
                0,
                async (test: Pausable) => {
                    test.pauses();
                    test.refused();
                },
            ],
            [
                'paused before its list is asked for',
                0,
                async (test: Pausable) => {
                    test.refused();
                    test.pauses();
                    await test.next();
                },
            ],
            [
                'paused, its list refused again',
                1,
                async (test: Pausable) => {
                    test.refused();
                    await test.next();
                    test.pauses();
                    test.refusedAgain();
                },
            ],
            [
                'left in pause while its list is asked for, its account silent then',
                1,
                async (test: Pausable) => {
                    test.refused();
                    await test.next();
                    test.pauses();
                    test.recovery.rest(listLost, test.fail);
                    test.ask.mockResolvedValueOnce('unreachable');
                },
            ],
        ])(
            'goes to the broadcast at « Lecture », as before: %s',
            async (_what, asked, cut) => {
                const test = pausable();
                await cut(test);
                expect(test.timers).toHaveLength(0);
                expect(test.hls.loadSource).not.toHaveBeenCalled();

                test.plays();
                await settle();
                await test.next();
                expect(test.hls.loadSource).toHaveBeenCalledTimes(1);
                expect(test.hls.startLoad).toHaveBeenCalledTimes(asked);
            }
        );

        it('changes nothing for a piece refused, for a picture that ends, nor for a film', () => {
            const film = setup(false);
            film.hls.emit(Hls.Events.FRAG_BUFFERED);
            film.hls.media = {
                currentTime: 100,
                playbackRate: 1,
                buffered: played([60, 120]),
            };
            for (const [test, lost] of [
                [channel(20), fragLost],
                [channel(1), listLost],
                [film, listLost],
            ] as const) {
                expect(test.recovery.handle(lost)).toBe(true);
                expect(test.onReconnecting).toHaveBeenCalledTimes(1);
                test.runTimers();
                expect(test.askSource).not.toHaveBeenCalled();
                expect(test.timers).toHaveLength(0);
            }
        });

        it('leaves nothing behind once another stream plays', async () => {
            const waiting = channel(20);
            waiting.refused();
            const asked = channel(20);
            asked.refused();
            await asked.next();
            for (const { recovery, timers, hls } of [waiting, asked]) {
                expect(timers).toHaveLength(1);
                recovery.dispose();
                expect(timers).toHaveLength(0);
                expect(
                    [...hls.handlers.values()].every(
                        (handlers) => handlers.length === 0
                    )
                ).toBe(true);
            }
        });
    });

    it('says how long the picture goes on, at its speed, up to the first hole', () => {
        const ahead = (currentTime: number, playbackRate = 1) =>
            msAhead({
                currentTime,
                playbackRate,
                buffered: played([0, 10], [12, 20]),
            });
        expect([ahead(4), ahead(4, 1.5), ahead(12)]).toEqual([
            6_000, 4_000, 8_000,
        ]);
        expect([ahead(10), ahead(11), ahead(20), msAhead(null)]).toEqual([
            0, 0, 0, 0,
        ]);
    });

    it('counts the seconds played over every range, none without a source', () => {
        expect(secondsPlayed({ played: played([0, 2], [10, 13.5]) })).toBe(5.5);
        expect(secondsPlayed({ played: played() })).toBe(0);
        expect(secondsPlayed(null)).toBe(0);
    });

    // C96-2 B, broken by H26-5-1b (ef43e7134): the channel reloaded the dead
    // address before Direct could try the account's backup.
    it('tells its host each reload it takes in charge, never a media recovery', () => {
        const { hls, recovery, onReconnecting, runTimers } = setup();
        expect(recovery.handle(fragLost)).toBe(false);
        expect(onReconnecting).not.toHaveBeenCalled();

        hls.emit(Hls.Events.FRAG_BUFFERED);
        recovery.handle(fragLost);
        expect(onReconnecting).toHaveBeenCalledTimes(1);
        // A second fatal while the reload waits is the same reload.
        recovery.handle(fragLost);
        expect(onReconnecting).toHaveBeenCalledTimes(1);
        runTimers();
        recovery.handle(fragLost);
        expect(onReconnecting).toHaveBeenCalledTimes(2);

        recovery.handle({
            type: ErrorTypes.MEDIA_ERROR,
            details: ErrorDetails.BUFFER_APPEND_ERROR,
            fatal: true,
        });
        expect(onReconnecting).toHaveBeenCalledTimes(2);
    });

    it('ignores a recoverable error and stops everything once disposed', () => {
        const { hls, recovery, timers } = setup();
        hls.emit(Hls.Events.FRAG_BUFFERED);
        expect(recovery.handle({ ...fragLost, fatal: false })).toBe(false);

        recovery.handle(fragLost);
        recovery.dispose();

        expect(timers).toHaveLength(0);
        expect(hls.off).toHaveBeenCalledWith(
            Hls.Events.FRAG_BUFFERED,
            expect.any(Function)
        );
        expect(recovery.handle(fragLost)).toBe(false);
        expect(hls.loadSource).not.toHaveBeenCalled();
    });
});

/** What hls.js loads its lists with: each request waits for its answer. */
class FakeLists implements Loader<PlaylistLoaderContext> {
    /** Those not read yet. */
    static sent: FakeLists[] = [];
    context: PlaylistLoaderContext | null = null;
    readonly stats = new LoadStats();
    private request!: PlaylistLoaderContext;
    private told: LoaderCallbacks<PlaylistLoaderContext> | null = null;

    get url(): string {
        return this.request.url;
    }

    load(
        context: PlaylistLoaderContext,
        _config: LoaderConfiguration,
        callbacks: LoaderCallbacks<PlaylistLoaderContext>
    ): void {
        this.context = this.request = context;
        this.told = callbacks;
        FakeLists.sent.push(this);
    }
    abort(): void {
        this.told = null;
    }
    destroy(): void {
        this.told = null;
    }

    /** `url`: where the request ended, after its redirect. */
    gives(url: string, data: string): void {
        const { loading } = this.stats;
        loading.start = loading.first = loading.end = performance.now();
        this.told?.onSuccess({ url, data }, this.stats, this.request, null);
    }
    refuses(): void {
        const refusal = { code: 509, text: '' };
        this.told?.onError(refusal, this.request, null, this.stats);
    }
    staysSilent(): void {
        this.told?.onTimeout(this.stats, this.request, null);
    }
}

// DEFAUT-CHAINE-REFUSEE-RECHARGEE-TROP-TOT-F3: hls.js itself, whose own list
// address is refused, and the recovery that asks the source for it.
describe('HlsListAgain', () => {
    const SOURCE = 'http://tv.example/live/u/p/1.m3u8';
    /** Where the source sends each session: the pieces are there too. */
    const session = (name: string) =>
        `http://edge.example/${name}/1.m3u8?token=${name}`;
    const byNumber = (number: number) => `1_${number}.ts`;
    /** Three pieces of ten seconds, from number `first`. */
    const list = (first: number, nameOf = byNumber, more: string[] = []) =>
        [
            '#EXTM3U',
            '#EXT-X-VERSION:3',
            '#EXT-X-TARGETDURATION:10',
            `#EXT-X-MEDIA-SEQUENCE:${first}`,
            ...more,
            ...[first, first + 1, first + 2].map(
                (number) => `#EXTINF:10.0,\n${nameOf(number)}`
            ),
            '',
        ].join('\n');
    const QUALITIES = [
        '#EXTM3U',
        '#EXT-X-STREAM-INF:BANDWIDTH=800000',
        'high/1.m3u8',
        '',
    ].join('\n');
    /** Said to last ten seconds, each piece really lasts a little less. */
    const PIECE_S = 9.7;
    const tenths = (seconds: number) => Math.round(seconds * 10) / 10;
    const engines: Hls[] = [];

    beforeEach(() => {
        jest.useFakeTimers();
        FakeLists.sent = [];
    });

    afterEach(() => {
        for (const hls of engines.splice(0)) hls.destroy();
        jest.useRealTimers();
    });

    /** What hls.js asks next, whatever it waits for first. */
    function next(): FakeLists {
        for (let i = 0; i < 100 && FakeLists.sent.length === 0; i++)
            jest.advanceTimersByTime(250);
        expect(FakeLists.sent).toHaveLength(1);
        return FakeLists.sent.splice(0)[0];
    }

    function open(first: string) {
        const again = new HlsListAgain(SOURCE);
        const hls = new Hls({
            enableWorker: false,
            pLoader: again.loader(FakeLists),
        });
        engines.push(hls);
        /** The pieces hls.js knows after each list: their place, their address. */
        const lists: string[][] = [];
        /** What was not taken in charge. */
        const errors: string[] = [];
        const recovery = new HlsFatalRecovery(
            {
                // No video here: what it would hold is said to the recovery.
                media: {
                    currentTime: 100,
                    playbackRate: 1,
                    buffered: played([60, 190]),
                },
                on: (event: string, told: () => void) => {
                    if (event === Hls.Events.FRAG_BUFFERED) told();
                    else hls.on(event as typeof Hls.Events.LEVEL_UPDATED, told);
                },
                startLoad: (place: number) => hls.startLoad(place),
                stopLoad: () => hls.stopLoad(),
            } as unknown as HlsRecoveryEngine,
            { url: SOURCE, isLive: () => true, play: jest.fn(), list: again }
        );
        hls.on(Hls.Events.LEVEL_UPDATED, (_, data: LevelUpdatedData) =>
            lists.push(
                data.details.fragments.map(
                    ({ start, url }) => `${tenths(start)} ${url}`
                )
            )
        );
        hls.on(Hls.Events.ERROR, (_, data) => {
            if (!recovery.handle(data)) errors.push(data.details);
        });
        hls.loadSource(SOURCE);
        next().gives(session('a'), first);
        return { hls, lists, errors };
    }

    /** All it holds is read: hls.js knows where each piece really is. */
    function read(hls: Hls): void {
        for (const piece of hls.levels[0].details?.fragments ?? []) {
            piece.startPTS = piece.startDTS = (piece.sn - 7) * PIECE_S;
            piece.endPTS = piece.endDTS = piece.startPTS + PIECE_S;
        }
    }

    /** Three times, at `address`: hls.js stops, and its recovery is called. */
    function stops(address: string, how: 'refuses' | 'staysSilent'): void {
        for (let i = 0; i < 3; i++) {
            const asked = next();
            expect(asked.url).toBe(address);
            asked[how]();
        }
    }

    it('goes on with the list the source gives, its pieces in another folder', () => {
        const { hls, lists, errors } = open(list(7));
        let address = session('a');
        for (const [how, name, first] of [
            ['refuses', 'b', 8],
            ['staysSilent', 'c', 9],
        ] as const) {
            stops(address, how);
            errors.length = 0;
            read(hls);
            const asked = next();
            expect(asked.url).toBe(SOURCE);
            address = session(name);
            // Its pieces named with their folder: the same pieces still.
            const named = (number: number) => `/${name}/${byNumber(number)}`;
            asked.gives(address, list(first, named));

            // Each piece where it was played, the next one right after.
            expect(lists[lists.length - 1]).toEqual(
                [first, first + 1, first + 2].map(
                    (number) =>
                        `${tenths((number - 7) * PIECE_S)} http://edge.example${named(number)}`
                )
            );
            expect(errors).toEqual([]);
        }
        expect(next().url).toBe(address);
    });

    it.each([
        [
            'other pieces under the same numbers',
            list(8, (number) => byNumber(number + 40)),
        ],
        ['no piece in common', list(50)],
        ['a list of qualities', QUALITIES],
    ])('refuses %s, and asks the source no more', (_what, other) => {
        const { lists, errors } = open(list(7));
        const before = lists.length;
        stops(session('a'), 'refuses');
        errors.length = 0;
        const asked = next();
        expect(asked.url).toBe(SOURCE);
        asked.gives(session('b'), other);
        expect(lists).toHaveLength(before);
        expect(errors).toEqual([]);

        const back = next();
        expect(back.url).toBe(session('a'));
        back.gives(session('a'), list(8));
        expect(lists[before][0]).toBe('10 http://edge.example/a/1_8.ts');
        stops(session('a'), 'refuses');
        expect(next().url).toBe(session('a'));
    });

    it('refuses a list a little behind, and asks the source for the next one', () => {
        const { lists, errors } = open(list(7));
        const before = lists.length;
        stops(session('a'), 'refuses');
        errors.length = 0;
        next().gives(session('b'), list(6));
        expect(lists).toHaveLength(before);

        const asked = next();
        expect(asked.url).toBe(SOURCE);
        asked.gives(session('b'), list(8));
        expect(lists[before][0]).toBe('10 http://edge.example/b/1_8.ts');
        expect(errors).toEqual([]);
    });

    const repeated = list(7, (number) => `piece.ts?n=${number}`);
    const lowLatency = list(7, byNumber, [
        '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,HOLD-BACK=30',
    ]);
    it.each([
        ['of one quality among others', QUALITIES, list(7)],
        ['whose pieces have one name', repeated, repeated],
        ['that hls.js asks for by number', lowLatency, lowLatency],
    ])('never asks the source for a list %s', (_what, first, then) => {
        const { errors } = open(first);
        const level = next();
        level.gives(level.url, then);
        for (let i = 0; i < 3; i++) next().refuses();
        errors.length = 0;

        const asked = next();
        expect(asked.url).toMatch(/^http:\/\/edge\.example\/a\//);
        expect(errors).toEqual([]);
    });
});
