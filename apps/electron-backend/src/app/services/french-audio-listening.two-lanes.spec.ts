import {
    heardFrenchKey,
    type HeardFrenchEntry,
} from '@iptvnator/shared/interfaces';
import type {
    FrenchAudioAccount,
    FrenchAudioCandidate,
} from '../database/operations/french-audio-candidates.operations';
import {
    FRENCH_AUDIO_LANES,
    FRENCH_AUDIO_MAX_FAILURES,
    FRENCH_AUDIO_PAUSE_MS,
    FRENCH_AUDIO_TELL_EVERY_MS,
    FRENCH_AUDIO_WRITE_EVERY,
    FrenchAudioListening,
    type FrenchAudioListeningDeps,
} from './french-audio-listening.service';

/**
 * 3R-ECOUTE-DEUX-FICHES (C325 c; Hugo, 3 Dec 2026 at 23:27: « l'ecoute a deux
 * fiches si mais il faut pas d'erreur »): two sheets read at once, never the
 * same one twice, the batches written one after the other, and back to one
 * sheet at a time at the first failure. The fake provider answers a sheet
 * only when the test says so: the sheets in flight are counted.
 */

const FRENCH_MOVIE = {
    info: { audio: { index: 1, tags: { language: 'fre' } } },
};
const DUTCH_MOVIE = {
    info: { audio: { index: 1, tags: { language: 'dut' } } },
};

const NOW = 1_800_000_000_000;

const movies = (count: number): FrenchAudioCandidate[] =>
    Array.from({ length: count }, (_, index) => ({
        type: 'movie' as const,
        xtreamId: index + 1,
        title: `Synthetic film ${index + 1}`,
        step: 2 as const,
    }));

const keysOf = (count: number): string[] =>
    movies(count).map((candidate) =>
        heardFrenchKey(candidate.type, candidate.xtreamId)
    );

function account(candidates: FrenchAudioCandidate[]): FrenchAudioAccount {
    return {
        playlistId: 'pl-1',
        serverUrl: 'http://synthetic.example:8080/',
        username: 'synthetic-user',
        password: 'synthetic-pass',
        userAgent: null,
        heard: {},
        candidates,
        copiesChanged: false,
    };
}

const idOf = (url: string) =>
    Number(
        new URL(url).searchParams.get('vod_id') ??
            new URL(url).searchParams.get('series_id')
    );

interface Counts {
    /** Sheets asked and not answered yet. */
    inFlight: number;
    maxInFlight: number;
    /** From the first sheet that failed on (-1 before it). */
    maxInFlightAfterFailure: number;
    /** Pauses begun and not over yet (held pauses only). */
    pausing: number;
    /**
     * From the first failure on: the most sheets in flight or pauses
     * running when a sheet is asked (-1 before it, or none asked since).
     */
    maxBesideAfterFailure: number;
    writesInFlight: number;
    maxWritesInFlight: number;
}

interface Provider {
    deps: FrenchAudioListeningDeps;
    log: string[];
    urls: string[];
    sleeps: number[];
    /** Each batch as it was sent. */
    writes: Array<Record<string, HeardFrenchEntry>>;
    /** What the table holds once the batches are answered. */
    stored: Record<string, HeardFrenchEntry>;
    /** The answers the test still holds, oldest first. */
    openSheets: Array<() => void>;
    openSleeps: Array<() => void>;
    openWrites: Array<() => void>;
    count: Counts;
    frenchOnly: { value: boolean };
    present: { value: boolean };
    clock: { value: number };
}

interface Held {
    /** Each batch answered only when the test says so. */
    writes?: boolean;
    /** Each pause over only when the test says so. */
    sleeps?: boolean;
}

function provider(
    candidates: FrenchAudioCandidate[],
    sheets: (url: string) => unknown,
    held: Held = {}
): Provider {
    const p: Provider = {
        deps: null as unknown as FrenchAudioListeningDeps,
        log: [],
        urls: [],
        sleeps: [],
        writes: [],
        stored: {},
        openSheets: [],
        openSleeps: [],
        openWrites: [],
        count: {
            inFlight: 0,
            maxInFlight: 0,
            maxInFlightAfterFailure: -1,
            pausing: 0,
            maxBesideAfterFailure: -1,
            writesInFlight: 0,
            maxWritesInFlight: 0,
        },
        frenchOnly: { value: true },
        present: { value: true },
        clock: { value: NOW },
    };
    const count = p.count;
    p.deps = {
        candidates: jest.fn(async () => [account(candidates)]),
        writeHeard: jest.fn(
            (playlistId: string, entries: [string, HeardFrenchEntry][]) => {
                expect(playlistId).toBe('pl-1');
                expect(entries.length).toBeGreaterThan(0);
                p.log.push('write');
                const batch = Object.fromEntries(entries);
                p.writes.push(batch);
                count.writesInFlight++;
                count.maxWritesInFlight = Math.max(
                    count.maxWritesInFlight,
                    count.writesInFlight
                );
                const answer = (): boolean => {
                    count.writesInFlight--;
                    Object.assign(p.stored, batch);
                    // The worker's word: the titles shown did not change.
                    return false;
                };
                if (held.writes !== true) return Promise.resolve(answer());
                return new Promise<boolean>((resolve) => {
                    p.openWrites.push(() => resolve(answer()));
                });
            }
        ),
        originalLanguage: async () => null,
        readSheet: jest.fn((url: string) => {
            p.log.push('sheet');
            p.urls.push(url);
            if (count.maxInFlightAfterFailure >= 0)
                count.maxBesideAfterFailure = Math.max(
                    count.maxBesideAfterFailure,
                    count.inFlight + count.pausing
                );
            count.inFlight++;
            count.maxInFlight = Math.max(count.maxInFlight, count.inFlight);
            if (count.maxInFlightAfterFailure >= 0)
                count.maxInFlightAfterFailure = Math.max(
                    count.maxInFlightAfterFailure,
                    count.inFlight
                );
            return new Promise<unknown>((resolve, reject) => {
                p.openSheets.push(() => {
                    count.inFlight--;
                    const sheet = sheets(url);
                    if (!(sheet instanceof Error)) {
                        resolve(sheet);
                        return;
                    }
                    if (count.maxInFlightAfterFailure < 0)
                        count.maxInFlightAfterFailure = count.inFlight;
                    reject(sheet);
                });
            });
        }),
        accountExists: jest.fn(async (playlistId: string) => {
            expect(playlistId).toBe('pl-1');
            return p.present.value;
        }),
        frenchOnly: () => p.frenchOnly.value,
        notifyChanged: jest.fn(() => {
            p.log.push('notify');
        }),
        now: () => p.clock.value,
        sleep: jest.fn((ms: number) => {
            p.sleeps.push(ms);
            if (held.sleeps !== true) return Promise.resolve();
            count.pausing++;
            return new Promise<void>((resolve) => {
                p.openSleeps.push(() => {
                    count.pausing--;
                    resolve();
                });
            });
        }),
    };
    return p;
}

/** Every promise of the pass settles before this one does. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Lets the lanes start all they can, then answers the oldest sheet (every
 * open sheet when `together`), a held pause only when no sheet is open, a
 * held batch only when neither is, until the pass ends.
 */
async function drive(
    p: Provider,
    pass: Promise<void>,
    together = false
): Promise<void> {
    let ended = false;
    void pass.then(
        () => {
            ended = true;
        },
        () => {
            ended = true;
        }
    );
    for (let turn = 0; turn < 2_000; turn++) {
        await flush();
        if (ended) return;
        const sheets = p.openSheets.splice(0, together ? Infinity : 1);
        if (sheets.length > 0) for (const answer of sheets) answer();
        else if (p.openSleeps.length > 0) p.openSleeps.shift()?.();
        else if (p.openWrites.length > 0) p.openWrites.shift()?.();
        else throw new Error('the pass waits on nothing this test holds');
    }
    throw new Error('the pass never ended');
}

async function listenAll(p: Provider, together = false): Promise<void> {
    const pass = new FrenchAudioListening(p.deps).run();
    await drive(p, pass, together);
    await pass;
}

const ORDERS = [
    ['the oldest answered first', false],
    ['both answered together', true],
] as const;

describe('FrenchAudioListening, two sheets at once (3R-ECOUTE-DEUX-FICHES, C325 c)', () => {
    it('reads two sheets at once', () => {
        expect(FRENCH_AUDIO_LANES).toBe(2);
    });

    it.each(ORDERS)(
        'reads two sheets at once, each one once, a pause after each, every verdict written (%s)',
        async (_, together) => {
            const p = provider(movies(6), () => DUTCH_MOVIE);
            const ids6 = keysOf(6);
            await listenAll(p, together);
            const { urls, sleeps, stored } = p;
            const maxInFlight = p.count.maxInFlight;
            expect(maxInFlight).toBe(2);
            expect(urls.map(idOf).sort((a, b) => a - b)).toEqual([
                1, 2, 3, 4, 5, 6,
            ]);
            expect(sleeps).toEqual(Array(6).fill(FRENCH_AUDIO_PAUSE_MS));
            expect(Object.keys(stored).sort()).toEqual(ids6.sort());
            // One batch at the end: fewer than 25 verdicts.
            expect(p.writes).toHaveLength(1);
        }
    );

    it('writes one batch at a time while both lanes read: 25, 25, then the 10 left', async () => {
        const p = provider(movies(60), () => DUTCH_MOVIE, { writes: true });
        await listenAll(p);
        const { writes, stored } = p;
        const maxWritesInFlight = p.count.maxWritesInFlight;
        expect(maxWritesInFlight).toBe(1);
        expect(writes.length).toBe(3);
        expect(Object.keys(stored).length).toBe(60);
        expect(writes.map((batch) => Object.keys(batch).length)).toEqual([
            FRENCH_AUDIO_WRITE_EVERY,
            FRENCH_AUDIO_WRITE_EVERY,
            10,
        ]);
        expect(p.count.maxInFlight).toBe(2);
        expect(p.urls.map(idOf).sort((a, b) => a - b)).toEqual(
            movies(60).map((candidate) => candidate.xtreamId)
        );
    });

    it.each(ORDERS)(
        'goes back to one sheet at a time at the first failure, and reads every other sheet once (%s)',
        async (_, together) => {
            const p = provider(movies(8), (url) =>
                idOf(url) === 1 ? new Error('synthetic failure') : DUTCH_MOVIE
            );
            await listenAll(p, together);
            const { urls } = p;
            const maxInFlightAfterFailure = p.count.maxInFlightAfterFailure;
            expect(maxInFlightAfterFailure).toBe(1);
            expect(new Set(urls.map(idOf)).size).toBe(8);
            // Two at once until the failure, each sheet asked once.
            expect(p.count.maxInFlight).toBe(2);
            expect(urls).toHaveLength(8);
            // The seven verdicts read are written.
            expect(Object.keys(p.stored).sort()).toEqual(
                keysOf(8).slice(1).sort()
            );
        }
    );

    it('after the first failure, never asks a sheet while another is in flight or in its pause', async () => {
        const p = provider(
            movies(8),
            (url) =>
                idOf(url) === 1 ? new Error('synthetic failure') : DUTCH_MOVIE,
            { sleeps: true }
        );
        await listenAll(p);
        // Each sheet after the failure starts alone, as with one lane.
        expect(p.count.maxBesideAfterFailure).toBe(0);
        expect(p.count.maxInFlight).toBe(2);
        expect(p.urls.map(idOf).sort((a, b) => a - b)).toEqual([
            1, 2, 3, 4, 5, 6, 7, 8,
        ]);
        expect(p.sleeps).toEqual(Array(8).fill(FRENCH_AUDIO_PAUSE_MS));
    });

    it('(kept) ends the pass after five failures in a row, counted across both lanes, nothing written', async () => {
        const p = provider(movies(10), () => new Error('synthetic failure'));
        await listenAll(p);
        const { urls, writes } = p;
        expect(urls.length).toBe(FRENCH_AUDIO_MAX_FAILURES);
        expect(writes).toEqual([]);
    });

    it.each([
        ['stopped', (listening: FrenchAudioListening) => listening.stop()],
        [
            '"French content only" unticked',
            (_: FrenchAudioListening, p: Provider) => {
                p.frenchOnly.value = false;
            },
        ],
    ])(
        'starts no new sheet once %s while two are in flight; those two finish',
        async (_, halt) => {
            const p = provider(movies(6), () => DUTCH_MOVIE);
            const listening = new FrenchAudioListening(p.deps);
            const pass = listening.run();
            await flush();
            expect(p.count.inFlight).toBe(2);
            halt(listening, p);
            await drive(p, pass);
            await pass;
            const { urls } = p;
            expect(urls.length).toBe(2);
            // What was read before the halt is kept, as with one lane.
            expect(Object.keys(p.stored).sort()).toEqual(keysOf(2).sort());
        }
    );

    it.each(ORDERS)(
        'a deleted account takes no new sheet and nothing is written after, with two in flight (%s)',
        async (_, together) => {
            const p = provider(movies(6), () => DUTCH_MOVIE);
            const listening = new FrenchAudioListening(p.deps);
            const pass = listening.run();
            await flush();
            expect(p.count.inFlight).toBe(2);
            listening.accountsRemoved();
            p.present.value = false;
            await drive(p, pass, together);
            await pass;
            const { urls, writes } = p;
            expect(urls.length).toBe(2);
            expect(writes).toEqual([]);
            expect(p.log).not.toContain('notify');
        }
    );

    it('(kept) one title only: one sheet in flight, read once, written once', async () => {
        const p = provider(movies(1), () => FRENCH_MOVIE);
        await listenAll(p);
        const maxInFlight = p.count.maxInFlight;
        expect(maxInFlight).toBe(1);
        expect(p.urls.map(idOf)).toEqual([1]);
        expect(p.writes).toHaveLength(1);
        expect(p.stored[heardFrenchKey('movie', 1)]).toMatchObject({
            f: true,
            v: 'french',
        });
    });

    it('a title shown otherwise, read while the other lane writes its batch, is still told after it is written', async () => {
        // 1 to 25 say Dutch (nothing shown changes), 26 says French.
        const p = provider(
            movies(26),
            (url) => (idOf(url) === 26 ? FRENCH_MOVIE : DUTCH_MOVIE),
            { writes: true }
        );
        const pass = new FrenchAudioListening(p.deps).run();
        await flush();
        // Over a minute since the pass began: each batch may tell.
        p.clock.value = NOW + FRENCH_AUDIO_TELL_EVERY_MS + 1_000;
        await drive(p, pass);
        await pass;
        expect(p.writes.map((batch) => Object.keys(batch).length)).toEqual([
            25, 1,
        ]);
        expect(p.stored[heardFrenchKey('movie', 26)]).toMatchObject({
            f: true,
        });
        // The screens are told after the batch that holds the French title.
        expect(p.log.lastIndexOf('notify')).toBeGreaterThan(
            p.log.lastIndexOf('write')
        );
    });

    it('a batch that fails ends the pass: the other lane takes no sheet more, then the failure comes out', async () => {
        const p = provider(movies(60), () => DUTCH_MOVIE);
        const failing = new Error('synthetic write failure');
        const pass = new FrenchAudioListening({
            ...p.deps,
            writeHeard: jest.fn(async () => {
                p.log.push('write');
                throw failing;
            }),
        }).run();
        await drive(p, pass);
        await expect(pass).rejects.toBe(failing);
        // The 25 of the batch, and at most the other lane's sheet in flight.
        expect(p.urls.length).toBeGreaterThanOrEqual(FRENCH_AUDIO_WRITE_EVERY);
        expect(p.urls.length).toBeLessThanOrEqual(
            FRENCH_AUDIO_WRITE_EVERY + FRENCH_AUDIO_LANES - 1
        );
        expect(p.log.filter((step) => step === 'write')).toHaveLength(1);
        expect(p.count.inFlight).toBe(0);
    });

    it('an account found gone by a batch gets no batch more, even one the other lane asked while it was written (the 1, 4 Dec 2026)', async () => {
        const p = provider(movies(60), () => DUTCH_MOVIE, { writes: true });
        // Deleted another way than the signal: the first batch's answer
        // says nothing changed, and the worker no longer knows the account.
        const heldWrite = p.deps.writeHeard;
        const writeHeard: FrenchAudioListeningDeps['writeHeard'] = async (
            playlistId,
            entries
        ) => {
            const answer = await heldWrite(playlistId, entries);
            p.present.value = false;
            return answer;
        };
        const pass = new FrenchAudioListening({ ...p.deps, writeHeard }).run();
        await drive(p, pass);
        await pass;
        // The other lane read 25 more while the first batch was held: a
        // second batch was asked before the account was found gone.
        expect(p.urls.length).toBeGreaterThanOrEqual(
            2 * FRENCH_AUDIO_WRITE_EVERY
        );
        expect(p.writes).toHaveLength(1);
        expect(p.log).not.toContain('notify');
        expect(p.count.inFlight).toBe(0);
    });
});
