import {
    HEARD_FRENCH_PREFIX,
    XTREAM_CLIENT_USER_AGENT,
    type HeardFrenchEntry,
} from '@iptvnator/shared/interfaces';
import type {
    FrenchAudioAccount,
    FrenchAudioCandidate,
} from '../database/operations/french-audio-candidates.operations';
import {
    FRENCH_AUDIO_MAX_FAILURES,
    FRENCH_AUDIO_MAX_ROUNDS,
    FRENCH_AUDIO_PAUSE_MS,
    FrenchAudioListening,
    sheetUrl,
    type FrenchAudioListeningDeps,
} from './french-audio-listening.service';

/** Synthetic sheets, as `get_vod_info` / `get_series_info` give them. */
const FRENCH_MOVIE = {
    info: { audio: { index: 1, tags: { language: 'fre' } } },
};
const DUTCH_MOVIE = {
    info: { audio: { index: 1, tags: { language: 'dut' } } },
};
const SILENT_MOVIE = { info: {} };
const FRENCH_SERIES = {
    episodes: {
        '1': [{ info: { audio: { index: 1, tags: { language: 'fra' } } } }],
    },
};

const NOW = 1_800_000_000_000;

function account(
    candidates: FrenchAudioCandidate[],
    extra: Partial<FrenchAudioAccount> = {}
): FrenchAudioAccount {
    return {
        playlistId: 'pl-1',
        serverUrl: 'http://synthetic.example:8080/',
        username: ' synthetic-user ',
        password: 'synthetic-pass ',
        userAgent: null,
        heard: {},
        candidates,
        ...extra,
    };
}

const movie = (
    xtreamId: number,
    title: string,
    step: 1 | 2 | 3
): FrenchAudioCandidate => ({ type: 'movie', xtreamId, title, step });

interface Harness {
    deps: FrenchAudioListeningDeps;
    log: string[];
    writes: Array<Record<string, HeardFrenchEntry>>;
    urls: string[];
    agents: string[];
    sleeps: number[];
    frenchOnly: { value: boolean };
}

function harness(
    rounds: FrenchAudioAccount[][],
    sheets: (url: string) => unknown
): Harness {
    const log: string[] = [];
    const writes: Array<Record<string, HeardFrenchEntry>> = [];
    const urls: string[] = [];
    const agents: string[] = [];
    const sleeps: number[] = [];
    const frenchOnly = { value: true };
    let round = 0;
    const deps: FrenchAudioListeningDeps = {
        candidates: jest.fn(async (now: number) => {
            expect(now).toBe(NOW);
            log.push('candidates');
            return rounds[Math.min(round++, rounds.length - 1)];
        }),
        writeHeard: jest.fn(async (key: string, value: string) => {
            expect(key).toBe(`${HEARD_FRENCH_PREFIX}pl-1`);
            log.push('write');
            writes.push(JSON.parse(value));
        }),
        readSheet: jest.fn(async (url: string, userAgent: string) => {
            log.push('sheet');
            urls.push(url);
            agents.push(userAgent);
            const sheet = sheets(url);
            if (sheet instanceof Error) throw sheet;
            return sheet;
        }),
        frenchOnly: () => frenchOnly.value,
        notifyChanged: jest.fn(() => log.push('notify')),
        now: () => NOW,
        sleep: jest.fn(async (ms: number) => {
            sleeps.push(ms);
        }),
    };
    return { deps, log, writes, urls, agents, sleeps, frenchOnly };
}

const idOf = (url: string) =>
    Number(
        new URL(url).searchParams.get('vod_id') ??
            new URL(url).searchParams.get('series_id')
    );

describe('FrenchAudioListening (C142 a)', () => {
    it('builds each sheet request like the catalog does: trimmed credentials, the right action', () => {
        const base = account([]);
        const vod = new URL(sheetUrl(base, { type: 'movie', xtreamId: 12 }));
        expect(vod.origin + vod.pathname).toBe(
            'http://synthetic.example:8080/player_api.php'
        );
        expect(Object.fromEntries(vod.searchParams)).toEqual({
            username: 'synthetic-user',
            password: 'synthetic-pass',
            action: 'get_vod_info',
            vod_id: '12',
        });
        const series = new URL(sheetUrl(base, { type: 'series', xtreamId: 7 }));
        expect(series.searchParams.get('action')).toBe('get_series_info');
        expect(series.searchParams.get('series_id')).toBe('7');
        expect(series.searchParams.has('vod_id')).toBe(false);
    });

    it('shows a name that says French at once, before any sheet is read, then keeps what its sheet says', async () => {
        const h = harness(
            [
                [
                    account([
                        movie(1, 'NL - Synthetic (VF)', 1),
                        movie(2, 'NL - Other (VFF)', 1),
                    ]),
                ],
            ],
            (url) => (idOf(url) === 1 ? SILENT_MOVIE : DUTCH_MOVIE)
        );

        await new FrenchAudioListening(h.deps).run();

        // The names first, written and announced, before the first sheet.
        expect(h.log.slice(0, 4)).toEqual([
            'candidates',
            'write',
            'notify',
            'sheet',
        ]);
        expect(h.writes[0]).toEqual({
            'movie:1': {
                f: true,
                v: 'unknown',
                n: 'NL - Synthetic (VF)',
                t: 0,
            },
            'movie:2': { f: true, v: 'unknown', n: 'NL - Other (VFF)', t: 0 },
        });
        // A silent sheet keeps the name's word; one Dutch track takes it back.
        expect(h.writes.at(-1)).toEqual({
            'movie:1': {
                f: true,
                v: 'unknown',
                n: 'NL - Synthetic (VF)',
                t: NOW,
            },
            'movie:2': { f: false, v: 'other', n: 'NL - Other (VFF)', t: NOW },
        });
        // Changed back: the screens are told again at the end.
        expect(h.log.at(-1)).toBe('notify');
        expect(h.agents).toEqual([
            XTREAM_CLIENT_USER_AGENT,
            XTREAM_CLIENT_USER_AGENT,
        ]);
    });

    it("reads one sheet at a time, 400 ms apart, with the source's own user agent", async () => {
        const h = harness(
            [
                [
                    account(
                        [movie(1, 'A', 2), movie(2, 'B', 2), movie(3, 'C', 2)],
                        { userAgent: 'Synthetic/1.0' }
                    ),
                ],
            ],
            () => SILENT_MOVIE
        );

        await new FrenchAudioListening(h.deps).run();

        expect(h.urls.map(idOf)).toEqual([1, 2, 3]);
        expect(h.agents).toEqual([
            'Synthetic/1.0',
            'Synthetic/1.0',
            'Synthetic/1.0',
        ]);
        expect(h.sleeps).toEqual([
            FRENCH_AUDIO_PAUSE_MS,
            FRENCH_AUDIO_PAUSE_MS,
            FRENCH_AUDIO_PAUSE_MS,
        ]);
        expect(FRENCH_AUDIO_PAUSE_MS).toBe(400);
        // Nothing became French: no write before the end, no reload asked.
        expect(h.log.filter((step) => step === 'write')).toHaveLength(1);
        expect(h.log).not.toContain('notify');
    });

    it('writes its verdicts every 25 sheets, so a quit loses little', async () => {
        const candidates = Array.from({ length: 30 }, (_, i) =>
            movie(i + 1, `T${i + 1}`, 2)
        );
        const h = harness([[account(candidates)]], () => SILENT_MOVIE);

        await new FrenchAudioListening(h.deps).run();

        expect(h.writes.map((write) => Object.keys(write).length)).toEqual([
            25, 30,
        ]);
    });

    it("ends a source's pass after five failures in a row, and counts again after a success", async () => {
        const candidates = Array.from({ length: 12 }, (_, i) =>
            movie(i + 1, `T${i + 1}`, 2)
        );
        const h = harness([[account(candidates)]], (url) =>
            // 1-4 fail, 5 answers, 6-10 fail: stops there, 11 and 12 never asked.
            idOf(url) === 5 ? FRENCH_MOVIE : new Error('ECONNRESET')
        );

        await new FrenchAudioListening(h.deps).run();

        expect(FRENCH_AUDIO_MAX_FAILURES).toBe(5);
        expect(h.urls.map(idOf)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        // A failed sheet writes nothing: read again on the next pass.
        expect(h.writes.at(-1)).toEqual({
            'movie:5': { f: true, v: 'french', n: 'T5', t: NOW },
        });
        expect(h.log.at(-1)).toBe('notify');
    });

    it('opens the whole category when a sampled sheet says French, a few rounds at most', async () => {
        const sample = [account([movie(100, 'NL - One', 3)])];
        const whole = [
            account([movie(101, 'NL - Two', 3), movie(102, 'NL - Three', 3)], {
                heard: {
                    'movie:100': {
                        f: true,
                        v: 'french',
                        n: 'NL - One',
                        t: NOW,
                    },
                },
            }),
        ];
        const h = harness([sample, whole, [account([])]], (url) =>
            idOf(url) === 102 ? DUTCH_MOVIE : FRENCH_MOVIE
        );

        await new FrenchAudioListening(h.deps).run();

        expect(h.log.filter((step) => step === 'candidates')).toHaveLength(3);
        expect(h.writes.at(-1)).toEqual({
            'movie:100': { f: true, v: 'french', n: 'NL - One', t: NOW },
            'movie:101': { f: true, v: 'french', n: 'NL - Two', t: NOW },
            'movie:102': { f: false, v: 'other', n: 'NL - Three', t: NOW },
        });

        // A category that keeps opening stops after FRENCH_AUDIO_MAX_ROUNDS.
        const endless = harness([sample], () => FRENCH_MOVIE);
        await new FrenchAudioListening(endless.deps).run();
        expect(
            endless.log.filter((step) => step === 'candidates')
        ).toHaveLength(FRENCH_AUDIO_MAX_ROUNDS);
    });

    it('a series is heard from its episodes', async () => {
        const h = harness(
            [
                [
                    account([
                        {
                            type: 'series',
                            xtreamId: 9,
                            title: 'DE - Synthetic',
                            step: 2,
                        },
                    ]),
                ],
            ],
            () => FRENCH_SERIES
        );

        await new FrenchAudioListening(h.deps).run();

        expect(new URL(h.urls[0]).searchParams.get('action')).toBe(
            'get_series_info'
        );
        expect(h.writes.at(-1)).toEqual({
            'series:9': { f: true, v: 'french', n: 'DE - Synthetic', t: NOW },
        });
    });

    it('does nothing while the option is off, stops when it is turned off, and never runs twice at once', async () => {
        const off = harness(
            [[account([movie(1, 'A', 2)])]],
            () => FRENCH_MOVIE
        );
        off.frenchOnly.value = false;
        await new FrenchAudioListening(off.deps).run();
        expect(off.log).toEqual([]);

        const turnedOff = harness(
            [[account([movie(1, 'A', 2), movie(2, 'B', 2), movie(3, 'C', 2)])]],
            (url) => {
                if (idOf(url) === 1) turnedOff.frenchOnly.value = false;
                return FRENCH_MOVIE;
            }
        );
        await new FrenchAudioListening(turnedOff.deps).run();
        expect(turnedOff.urls.map(idOf)).toEqual([1]);
        // What was heard before is kept.
        expect(turnedOff.writes.at(-1)).toEqual({
            'movie:1': { f: true, v: 'french', n: 'A', t: NOW },
        });

        // Asked again mid-pass (an import ended): one more pass after it, never two at once.
        const twice = harness(
            [[account([movie(1, 'A', 2)])]],
            () => SILENT_MOVIE
        );
        let inPass = 0;
        let mostAtOnce = 0;
        const candidates = twice.deps.candidates;
        const listening = new FrenchAudioListening({
            ...twice.deps,
            candidates: async (now) => {
                mostAtOnce = Math.max(mostAtOnce, ++inPass);
                await Promise.resolve();
                inPass--;
                return candidates(now);
            },
        });
        await Promise.all([listening.run(), listening.run(), listening.run()]);
        expect(twice.log.filter((step) => step === 'candidates')).toHaveLength(
            2
        );
        expect(mostAtOnce).toBe(1);
        await listening.run();
        expect(twice.log.filter((step) => step === 'candidates')).toHaveLength(
            3
        );

        const stopped = harness(
            [[account([movie(1, 'A', 2)])]],
            () => FRENCH_MOVIE
        );
        const stopping = new FrenchAudioListening(stopped.deps);
        stopping.stop();
        await stopping.run();
        expect(stopped.log).toEqual([]);
    });
});
