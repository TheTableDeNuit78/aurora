import {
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
    FRENCH_AUDIO_MAX_TMDB_FAILURES,
    FRENCH_AUDIO_PAUSE_MS,
    FRENCH_AUDIO_TELL_EVERY_MS,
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
        copiesChanged: false,
        ...extra,
    };
}

const movie = (
    xtreamId: number,
    title: string,
    step: FrenchAudioCandidate['step']
): FrenchAudioCandidate => ({ type: 'movie', xtreamId, title, step });

interface Harness {
    deps: FrenchAudioListeningDeps;
    log: string[];
    /** Each batch as it was sent. */
    writes: Array<Record<string, HeardFrenchEntry>>;
    /** What the table holds after every batch. */
    stored: Record<string, HeardFrenchEntry>;
    urls: string[];
    agents: string[];
    sleeps: number[];
    frenchOnly: { value: boolean };
    /** Whether the account is still in the base (3R-ECOUTE-COMPTE-SUPPRIME). */
    present: { value: boolean };
}

function harness(
    rounds: FrenchAudioAccount[][],
    sheets: (url: string) => unknown
): Harness {
    const log: string[] = [];
    const writes: Array<Record<string, HeardFrenchEntry>> = [];
    const stored: Record<string, HeardFrenchEntry> = {};
    const urls: string[] = [];
    const agents: string[] = [];
    const sleeps: number[] = [];
    const frenchOnly = { value: true };
    const present = { value: true };
    let round = 0;
    const deps: FrenchAudioListeningDeps = {
        // The choice no longer weighs the hour (3R-ECOUTE-NEUFS-RENOMMES).
        candidates: jest.fn(async (...args: unknown[]) => {
            expect(args).toEqual([]);
            log.push('candidates');
            return rounds[Math.min(round++, rounds.length - 1)];
        }),
        writeHeard: jest.fn(
            async (
                playlistId: string,
                entries: [string, HeardFrenchEntry][]
            ) => {
                expect(playlistId).toBe('pl-1');
                expect(entries.length).toBeGreaterThan(0);
                log.push('write');
                const batch = Object.fromEntries(entries);
                writes.push(batch);
                Object.assign(stored, batch);
                // The worker's word: the titles shown did not change.
                return false;
            }
        ),
        readSheet: jest.fn(async (url: string, userAgent: string) => {
            log.push('sheet');
            urls.push(url);
            agents.push(userAgent);
            const sheet = sheets(url);
            if (sheet instanceof Error) throw sheet;
            return sheet;
        }),
        // TMDB off, unless a test says otherwise.
        originalLanguage: jest.fn(async () => null),
        accountExists: jest.fn(async (playlistId: string) => {
            expect(playlistId).toBe('pl-1');
            return present.value;
        }),
        frenchOnly: () => frenchOnly.value,
        notifyChanged: jest.fn(() => log.push('notify')),
        now: () => NOW,
        sleep: jest.fn(async (ms: number) => {
            sleeps.push(ms);
        }),
    };
    return {
        deps,
        log,
        writes,
        stored,
        urls,
        agents,
        sleeps,
        frenchOnly,
        present,
    };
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

    // Hugo, 20 Dec 2026 at 01:25: the pass finds the French copies first.
    it('tells the screens that French copies came or left before any sheet is read, and nothing when they are the same', async () => {
        const passWith = async (copiesChanged: boolean) => {
            const h = harness(
                [[account([movie(1, 'NL - Synthetic', 2)], { copiesChanged })]],
                () => DUTCH_MOVIE
            );
            await new FrenchAudioListening(h.deps).run();
            return h.log;
        };
        expect(await passWith(true)).toEqual([
            'candidates',
            'notify',
            'sheet',
            'write',
        ]);
        expect(await passWith(false)).toEqual(['candidates', 'sheet', 'write']);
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

    it("reads each sheet once, each lane 400 ms apart, with the source's own user agent", async () => {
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

    // Hugo, 20 Dec 2026 at 01:55 and 02:01: « le plus susceptible ».
    it('notes the hidden titles whose sheet says French is spoken, and nothing of their tracks', async () => {
        const info = { country: 'English, Français' };
        const h = harness(
            [
                [
                    account([
                        movie(1, 'NL - Likely', 2),
                        movie(2, 'NL - Silent', 2),
                        movie(3, 'NL - Its Track Says Dutch', 2),
                        movie(4, 'NL - Its Track Says French', 2),
                        movie(5, 'NL - Named (VF)', 1),
                    ]),
                ],
            ],
            (url) =>
                [
                    { info },
                    SILENT_MOVIE,
                    { info: { ...DUTCH_MOVIE.info, ...info } },
                    { info: { ...FRENCH_MOVIE.info, ...info } },
                    { info },
                ][idOf(url) - 1]
        );

        await new FrenchAudioListening(h.deps).run();

        expect(
            Object.entries(h.stored).map(([id, { likely }]) => [id, likely])
        ).toEqual([
            ['movie:5', undefined],
            ['movie:1', true],
            ['movie:2', undefined],
            ['movie:3', undefined],
            ['movie:4', undefined],
        ]);
    });

    // 3R-PISTES-LANGUE-ORIGINE-TMDB: 20 of the 37 hidden films heard in
    // French on Hugo's provider have a sheet that names no country at all.
    describe('a sheet that names no country', () => {
        const likelyOf = (h: Harness) =>
            Object.entries(h.stored)
                .filter(([, { likely }]) => likely)
                .map(([id]) => id);

        it('asks TMDB its original language, once and by its number, only when the sheet says nothing else', async () => {
            const series: FrenchAudioCandidate = {
                type: 'series',
                xtreamId: 8,
                title: 'NL - Series',
                step: 2,
            };
            const h = harness(
                [
                    [
                        account([
                            movie(1, 'NL - Of French Origin', 2),
                            movie(2, 'NL - Of Dutch Origin', 2),
                            movie(3, 'NL - Unknown To TMDB', 2),
                            movie(4, 'NL - No Number', 2),
                            movie(5, 'NL - Says Its Country', 2),
                            movie(6, 'NL - Its Track Says Dutch', 2),
                            movie(7, 'NL - Named (VF)', 1),
                            series,
                        ]),
                    ],
                ],
                (url) =>
                    [
                        { info: { country: '', tmdb_id: '101' } },
                        { info: { tmdb_id: '102' } },
                        { info: { tmdb_id: '103' } },
                        { info: { country: '', tmdb_id: '' } },
                        { info: { country: 'Nederlands', tmdb_id: '105' } },
                        { info: { ...DUTCH_MOVIE.info, tmdb_id: '106' } },
                        { info: { tmdb_id: '107' } },
                        { info: { tmdb: 108 } },
                    ][Number(/(?:vod|series)_id=(\d+)/.exec(url)?.[1]) - 1]
            );
            const languages: Record<number, string | null> = {
                101: 'fr',
                102: 'nl',
                103: null,
                108: 'fr',
            };
            h.deps = {
                ...h.deps,
                originalLanguage: jest.fn(
                    async (_type, tmdbId) => languages[tmdbId]
                ),
            };

            await new FrenchAudioListening(h.deps).run();

            expect((h.deps.originalLanguage as jest.Mock).mock.calls).toEqual([
                ['movie', 101],
                ['movie', 102],
                ['movie', 103],
                ['series', 108],
            ]);
            expect(likelyOf(h)).toEqual(['movie:1', 'series:8']);
            // Only a reason to read its file: nothing is shown for it, the
            // screens are told of the one named only.
            expect(h.stored['movie:1']).toEqual({
                f: false,
                v: 'unknown',
                n: 'NL - Of French Origin',
                t: NOW,
                likely: true,
            });
            expect(h.log.filter((step) => step === 'notify')).toHaveLength(1);
            expect(h.log.indexOf('notify')).toBeLessThan(
                h.log.indexOf('sheet')
            );
        });

        it('TMDB failing stops no sheet, and is asked no more after three failures in a row until the next pass', async () => {
            const candidates = Array.from({ length: 10 }, (_, i) =>
                movie(i + 1, `T${i + 1}`, 2)
            );
            const h = harness([[account(candidates)]], (url) => ({
                info: { tmdb_id: idOf(url) },
            }));
            const asked: number[] = [];
            h.deps = {
                ...h.deps,
                originalLanguage: async (_type, tmdbId) => {
                    asked.push(tmdbId);
                    // 1 and 2 fail, 3 answers, 4 to 6 fail: 7 to 10 not asked.
                    if (tmdbId === 3) return 'fr';
                    throw new Error('HTTP 500');
                },
            };
            const listening = new FrenchAudioListening(h.deps);

            await listening.run();

            expect(FRENCH_AUDIO_MAX_TMDB_FAILURES).toBe(3);
            expect(asked).toEqual([1, 2, 3, 4, 5, 6]);
            // Every sheet read and noted, both lanes to the end.
            expect(h.urls.map(idOf)).toEqual(candidates.map((c) => c.xtreamId));
            expect(Object.keys(h.stored)).toHaveLength(10);
            expect(likelyOf(h)).toEqual(['movie:3']);

            // An hour later: asked again.
            asked.length = 0;
            await listening.run();
            expect(asked.slice(0, 3)).toEqual([1, 2, 3]);
        });
    });

    it('writes its verdicts every 25 sheets, so a quit loses little', async () => {
        const candidates = Array.from({ length: 30 }, (_, i) =>
            movie(i + 1, `T${i + 1}`, 2)
        );
        const h = harness([[account(candidates)]], () => SILENT_MOVIE);

        await new FrenchAudioListening(h.deps).run();

        // 3R-ECOUTE-TOUT: each batch carries only the titles read since the
        // last one, never the whole account again.
        expect(h.writes.map((write) => Object.keys(write).length)).toEqual([
            25, 5,
        ]);
        expect(Object.keys(h.writes[1])).toEqual([
            'movie:26',
            'movie:27',
            'movie:28',
            'movie:29',
            'movie:30',
        ]);
        expect(Object.keys(h.stored)).toHaveLength(30);
    });

    it('never sends again a verdict it did not read in this pass', async () => {
        const known: HeardFrenchEntry = {
            f: true,
            v: 'french',
            n: 'NL - Known',
            t: NOW - 1,
        };
        const h = harness(
            [
                [
                    account([movie(1, 'NL - New', 2)], {
                        heard: { 'movie:50': known },
                    }),
                ],
            ],
            () => DUTCH_MOVIE
        );

        await new FrenchAudioListening(h.deps).run();

        expect(h.writes).toEqual([
            { 'movie:1': { f: false, v: 'other', n: 'NL - New', t: NOW } },
        ]);
        expect(h.log).not.toContain('notify');

        // The worker says the titles shown changed (its row was written
        // again) though no `f` flipped here: the screens are told, once.
        const told = harness(
            [[account([movie(2, 'NL - Other', 2)])]],
            () => SILENT_MOVIE
        );
        const listening = new FrenchAudioListening({
            ...told.deps,
            writeHeard: async (playlistId, entries) => {
                await told.deps.writeHeard(playlistId, entries);
                return true;
            },
        });
        await listening.run();
        expect(told.log).toEqual(['candidates', 'sheet', 'write', 'notify']);

        // Nothing read, nothing written: no empty batch either.
        const idle = harness([[account([])]], () => FRENCH_MOVIE);
        await new FrenchAudioListening(idle.deps).run();
        expect(idle.log).toEqual(['candidates']);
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
        expect(h.stored).toEqual({
            'movie:100': { f: true, v: 'french', n: 'NL - One', t: NOW },
            'movie:101': { f: true, v: 'french', n: 'NL - Two', t: NOW },
            'movie:102': { f: false, v: 'other', n: 'NL - Three', t: NOW },
        });
        // The second round's batch: its own two titles, not the first's again.
        expect(Object.keys(h.writes.at(-1) ?? {})).toEqual([
            'movie:101',
            'movie:102',
        ]);

        // A category that keeps opening stops after FRENCH_AUDIO_MAX_ROUNDS.
        const endless = harness([sample], () => FRENCH_MOVIE);
        await new FrenchAudioListening(endless.deps).run();
        expect(
            endless.log.filter((step) => step === 'candidates')
        ).toHaveLength(FRENCH_AUDIO_MAX_ROUNDS);
    });

    // C290 b: the last step reads every other title already; a French one
    // there opens no category, so no round more.
    it('a French title of the last step opens no round more', async () => {
        const h = harness(
            [[account([movie(7, 'NL - Seven', 4)])], [account([])]],
            () => FRENCH_MOVIE
        );

        await new FrenchAudioListening(h.deps).run();

        expect(h.log.filter((step) => step === 'candidates')).toHaveLength(1);
        expect(h.stored['movie:7']).toEqual({
            f: true,
            v: 'french',
            n: 'NL - Seven',
            t: NOW,
        });
    });

    it('a long pass tells the screens as it goes, once a minute at most', async () => {
        const titles = Array.from({ length: 100 }, (_, i) =>
            movie(200 + i, `NL - Long ${i}`, 4)
        );
        // A second goes by at each reading of the clock (one per sheet); the
        // round starts at NOW.
        const ticking = () => {
            let clock = NOW - 1_000;
            return () => (clock += 1_000);
        };
        const h = harness(
            [[account(titles)], [account([])]],
            () => FRENCH_MOVIE
        );

        await new FrenchAudioListening({ ...h.deps, now: ticking() }).run();

        expect(FRENCH_AUDIO_TELL_EVERY_MS).toBe(60_000);
        const sheets = h.log
            .map((step, index) => (step === 'sheet' ? index : -1))
            .filter((index) => index >= 0);
        const notifies = h.log
            .map((step, index) => (step === 'notify' ? index : -1))
            .filter((index) => index >= 0);
        const batches = h.log
            .map((step, index) => (step === 'write' ? index : -1))
            .filter((index) => index >= 0);
        // Four batches of 25, about 26 s apart: told after the third (more
        // than a minute in), before the fourth, then once at the end —
        // never after each batch, never only at the end. Two lanes
        // (3R-ECOUTE-DEUX-FICHES): the other lane's 76th sheet is asked
        // while the third batch is written, the 77th only after the tell.
        expect(h.writes).toHaveLength(4);
        expect(notifies).toHaveLength(2);
        expect(notifies[0]).toBeGreaterThan(sheets[74]);
        expect(notifies[0]).toBeGreaterThan(batches[2]);
        expect(notifies[0]).toBeLessThan(batches[3]);
        expect(notifies[0]).toBeLessThan(sheets[76]);
        expect(notifies[1]).toBeGreaterThan(sheets[99]);

        // Nothing shown changed: never told.
        const quiet = harness(
            [[account(titles)], [account([])]],
            () => DUTCH_MOVIE
        );
        await new FrenchAudioListening({ ...quiet.deps, now: ticking() }).run();
        expect(quiet.log.filter((step) => step === 'notify')).toEqual([]);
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
            candidates: async () => {
                mostAtOnce = Math.max(mostAtOnce, ++inPass);
                await Promise.resolve();
                inPass--;
                return candidates();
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

    // 3R-ECOUTE-COMPTE-SUPPRIME (Hugo, 3 Dec 2026 at 23:19: « actuellement
    // elle lit en arreire plan nan? »): his account deleted at 23:06, the pass
    // read its 46 944 sheets on for hours, writing nothing, before his new one.
    it('a deleted account is read no more, and the next account still is', async () => {
        const gone = new Set<string>();
        const thirty = Array.from({ length: 30 }, (_, i) =>
            movie(i + 1, `T${i + 1}`, 2)
        );
        const h = harness(
            [
                [
                    account(thirty),
                    account([movie(100, 'Kept', 2)], { playlistId: 'pl-2' }),
                ],
            ],
            (url) => {
                // Deleted while its third sheet is read: the PC's handler signals it.
                if (idOf(url) === 3) {
                    gone.add('pl-1');
                    listening.accountsRemoved();
                }
                return SILENT_MOVIE;
            }
        );
        const written: string[] = [];
        const exists = jest.fn(async (id: string) => !gone.has(id));
        const listening = new FrenchAudioListening({
            ...h.deps,
            accountExists: exists,
            writeHeard: async (playlistId, entries) => {
                written.push(`${playlistId}:${entries.length}`);
                return false;
            },
        });
        await listening.run();
        expect(h.urls.map(idOf)).toEqual([1, 2, 3, 100]);
        // Nothing more for the deleted one; the other's verdict is written.
        expect(written).toEqual(['pl-2:1']);

        // Deleted another way (no signal): its next batch says so, nothing more is read.
        const quiet = harness(
            [
                [
                    account(
                        Array.from({ length: 60 }, (_, i) =>
                            movie(i + 1, `T${i + 1}`, 2)
                        )
                    ),
                ],
            ],
            (url) => {
                if (idOf(url) === 10) quiet.present.value = false;
                return SILENT_MOVIE;
            }
        );
        await new FrenchAudioListening(quiet.deps).run();
        // Two lanes (3R-ECOUTE-DEUX-FICHES): the other lane's 26th sheet,
        // already asked when the batch says the account is gone, finishes;
        // none after it, and its verdict is not written.
        expect(quiet.urls.map(idOf)).toEqual(
            Array.from({ length: 26 }, (_, i) => i + 1)
        );
        expect(quiet.writes).toHaveLength(1);

        // A deletion cancelled midway: its account is still there, read on;
        // asked once for the signal, once after the batch, never per sheet.
        const kept = harness(
            [
                [
                    account(
                        Array.from({ length: 5 }, (_, i) =>
                            movie(i + 1, `T${i + 1}`, 2)
                        )
                    ),
                ],
            ],
            (url) => {
                if (idOf(url) === 2) keptListening.accountsRemoved();
                return SILENT_MOVIE;
            }
        );
        const keptListening = new FrenchAudioListening(kept.deps);
        await keptListening.run();
        expect(kept.urls.map(idOf)).toEqual([1, 2, 3, 4, 5]);
        expect(kept.writes.map((write) => Object.keys(write).length)).toEqual([
            5,
        ]);
        expect(kept.deps.accountExists).toHaveBeenCalledTimes(2);

        // Deleted while the list is made: not one sheet, not even its French names.
        const late = harness(
            [[account([movie(1, 'FR - Named', 1), movie(2, 'T2', 2)])]],
            () => FRENCH_MOVIE
        );
        const lateListening = new FrenchAudioListening({
            ...late.deps,
            candidates: async () => {
                lateListening.accountsRemoved();
                late.present.value = false;
                return late.deps.candidates();
            },
        });
        await lateListening.run();
        expect(late.urls).toEqual([]);
        expect(late.writes).toEqual([]);
        expect(late.log).toEqual(['candidates']);
    });
});
