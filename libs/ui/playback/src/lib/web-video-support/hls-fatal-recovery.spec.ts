import Hls, { ErrorDetails, ErrorTypes } from 'hls.js';
import {
    decideHlsFatalRecovery,
    HlsFatalRecovery,
    type HlsRecoveryEngine,
    hlsReloadDelayMs,
    LIVE_MAX_NETWORK_ATTEMPTS,
    MEDIA_RECOVERED_AFTER_PLAYED_S,
    REFUSED_SOURCE_MAX_ATTEMPTS,
    secondsPlayed,
    SILENT_CAME_BACK_MS,
    VOD_MAX_NETWORK_ATTEMPTS,
} from './hls-fatal-recovery';
import type { AskPlaceBeforeRestart } from './place-before-restart';

/** An element's `played`: its ranges, in seconds. */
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
    media: { currentTime: number; played?: TimeRanges } | null = {
        currentTime: 0,
    };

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

    function setup(isLive = true, askPlace?: AskPlaceBeforeRestart) {
        const hls = new FakeHls();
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
