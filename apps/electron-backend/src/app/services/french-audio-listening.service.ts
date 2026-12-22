import {
    XTREAM_CLIENT_USER_AGENT,
    frenchAudioVerdict,
    heardFrenchKey,
    isFrenchAudioLanguage,
    normalizeXtreamServerUrl,
    sheetAudio,
    sheetSaysFrenchSpoken,
    sheetTmdbIdWithoutCountry,
    shownAsFrench,
    type HeardFrenchEntry,
} from '@iptvnator/shared/interfaces';
import type {
    FrenchAudioAccount,
    FrenchAudioCandidate,
} from '../database/operations/french-audio-candidates.operations';

/**
 * The French-sound listening (C142 a, Hugo, 25 Nov 2026 at 16:22; « je ne
 * veux pas cacher un film en fr »; 16:06: no stream ever opened): while "Show
 * French content only" is on, the films and series it hides are checked
 * against their provider sheet — `get_vod_info` / `get_series_info`, two at
 * a time, each lane 400 ms apart (3R-ECOUTE-DEUX-FICHES, C325 c: 1.66 times
 * as many sheets a minute, measured on Hugo's provider with no error more),
 * one at a time from a source's first failure on — and those that carry a
 * French track come back (under « Aussi en français » when their category
 * stays hidden). A name that says French shows at once, before its sheet is
 * read, unless that sheet then says one other track.
 *
 * A first pass a minute after the start, then every hour and whenever the
 * option is ticked again; nothing while it is off. Never the connectivity
 * guard of the catalog requests: a sheet failing in the background must not
 * stop Hugo's browsing. Five failures in a row end a source's pass.
 */
export interface FrenchAudioListeningDeps {
    readonly candidates: () => Promise<FrenchAudioAccount[]>;
    /**
     * The titles read since the last batch, one row each (3R-ECOUTE-TOUT):
     * never the account's whole map again, 11.3 MB once every hidden title
     * is read.
     */
    readonly writeHeard: (
        playlistId: string,
        entries: [string, HeardFrenchEntry][]
    ) => Promise<boolean>;
    readonly readSheet: (url: string, userAgent: string) => Promise<unknown>;
    /**
     * A title's original language by its TMDB number (« fr »), null when TMDB
     * is off or does not know the title; throws when TMDB does not answer.
     */
    readonly originalLanguage: (
        type: FrenchAudioCandidate['type'],
        tmdbId: number
    ) => Promise<string | null>;
    /**
     * 3R-ECOUTE-COMPTE-SUPPRIME: whether the account is still there. Asked
     * after a deletion was signalled, and after a batch that changed nothing
     * (the worker says `false` too for an account gone): a deleted account's
     * sheets are never read on for hours.
     */
    readonly accountExists: (playlistId: string) => Promise<boolean>;
    readonly frenchOnly: () => boolean;
    readonly notifyChanged: () => void;
    readonly now: () => number;
    readonly sleep: (ms: number) => Promise<void>;
}

export const FRENCH_AUDIO_PAUSE_MS = 400;
export const FRENCH_AUDIO_WRITE_EVERY = 25;
export const FRENCH_AUDIO_MAX_FAILURES = 5;
/** TMDB failing that many times in a row is asked nothing more until the next pass. */
export const FRENCH_AUDIO_MAX_TMDB_FAILURES = 3;
/**
 * Sheets read at once (3R-ECOUTE-DEUX-FICHES; Hugo, 3 Dec 2026 at 23:27:
 * « l'ecoute a deux fiches si mais il faut pas d'erreur »): one only from a
 * source's first failure to the end of its pass.
 */
export const FRENCH_AUDIO_LANES = 2;
/** A sheet that said French in a sample opens its whole category: so many rounds at most. */
export const FRENCH_AUDIO_MAX_ROUNDS = 5;
/**
 * A pass over every hidden title (C290 b) lasts hours: what it finds is shown
 * as it goes, the screens told once a minute at most.
 */
export const FRENCH_AUDIO_TELL_EVERY_MS = 60_000;

export function sheetUrl(
    account: Pick<FrenchAudioAccount, 'serverUrl' | 'username' | 'password'>,
    candidate: Pick<FrenchAudioCandidate, 'type' | 'xtreamId'>
): string {
    const url = new URL(
        `${normalizeXtreamServerUrl(account.serverUrl)}/player_api.php`
    );
    url.searchParams.append('username', account.username.trim());
    url.searchParams.append('password', account.password.trim());
    const movie = candidate.type === 'movie';
    url.searchParams.append(
        'action',
        movie ? 'get_vod_info' : 'get_series_info'
    );
    url.searchParams.append(
        movie ? 'vod_id' : 'series_id',
        String(candidate.xtreamId)
    );
    return url.toString();
}

export class FrenchAudioListening {
    private running: Promise<void> | null = null;
    private again = false;
    private stopped = false;
    /** Counts the deletions signalled: a listening checks its account when it moved. */
    private removals = 0;
    /** TMDB's failures in a row, in this pass. */
    private tmdbFailures = 0;

    constructor(private readonly deps: FrenchAudioListeningDeps) {}

    stop(): void {
        this.stopped = true;
    }

    /**
     * An account was deleted (or all of them): each account being listened
     * to checks it is still there before its next sheet. A deletion
     * cancelled midway keeps its account, which is then listened to on.
     */
    accountsRemoved(): void {
        this.removals++;
    }

    /**
     * One pass. Asked while one runs, never a second at once: one more pass
     * follows it, for the titles an import added meanwhile.
     */
    run(): Promise<void> {
        if (this.stopped || !this.deps.frenchOnly()) return Promise.resolve();
        if (this.running) {
            this.again = true;
            return this.running;
        }
        const pass = this.passes();
        this.running = pass;
        return pass;
    }

    private async passes(): Promise<void> {
        try {
            do {
                this.again = false;
                await this.pass();
            } while (this.again && this.active());
        } finally {
            this.running = null;
            this.again = false;
        }
    }

    private active(): boolean {
        return !this.stopped && this.deps.frenchOnly();
    }

    /**
     * 3R-PISTES-LANGUE-ORIGINE-TMDB (Hugo, 20 Dec 2026 at 02:01: « le plus
     * susceptible »): is a title whose sheet names no country of French
     * origin, by TMDB? Asked once a title, as its sheet is read once. TMDB
     * failing never stops the listening: the title is noted without it.
     */
    private async ofFrenchOrigin(
        type: FrenchAudioCandidate['type'],
        sheet: unknown
    ): Promise<boolean> {
        const tmdbId = sheetTmdbIdWithoutCountry(sheet);
        if (
            tmdbId === null ||
            this.tmdbFailures >= FRENCH_AUDIO_MAX_TMDB_FAILURES
        )
            return false;
        try {
            const language = await this.deps.originalLanguage(type, tmdbId);
            this.tmdbFailures = 0;
            return isFrenchAudioLanguage(language);
        } catch {
            this.tmdbFailures++;
            return false;
        }
    }

    private async pass(): Promise<void> {
        this.tmdbFailures = 0;
        for (let round = 0; round < FRENCH_AUDIO_MAX_ROUNDS; round++) {
            if (!this.active()) return;
            // A deletion while the list is made: its account is checked first.
            const asked = this.removals;
            const accounts = await this.deps.candidates();
            // A French copy came or left: told now, the sheets take hours.
            if (accounts.some((account) => account.copiesChanged))
                this.deps.notifyChanged();
            let openedCategory = false;
            let changed = false;
            for (const account of accounts) {
                if (!this.active()) break;
                const result = await this.listen(account, asked);
                openedCategory ||= result.openedCategory;
                changed ||= result.changed;
            }
            if (changed) this.deps.notifyChanged();
            if (!openedCategory) return;
        }
    }

    private async listen(
        account: FrenchAudioAccount,
        asked: number
    ): Promise<{ openedCategory: boolean; changed: boolean }> {
        // 3R-ECOUTE-COMPTE-SUPPRIME: gone, nothing more is read or written.
        let gone = false;
        let checked = asked;
        // One question at a time, that both lanes wait for: a lane never
        // takes a sheet while the other asks whether the account is there.
        let checking: Promise<void> | null = null;
        const goneSince = async (): Promise<boolean> => {
            while (!gone && (checking || this.removals !== checked)) {
                if (!checking) {
                    checked = this.removals;
                    checking = this.deps
                        .accountExists(account.playlistId)
                        .then((exists) => {
                            if (!exists) gone = true;
                        })
                        .finally(() => {
                            checking = null;
                        });
                }
                await checking;
            }
            return gone;
        };
        if (await goneSince()) return { openedCategory: false, changed: false };
        const heard: Record<string, HeardFrenchEntry> = { ...account.heard };
        // What changed since the last batch: only that is written.
        let pending: Record<string, HeardFrenchEntry> = {};
        let unwritten = 0;
        // A verdict noted since the last batch shows its title otherwise:
        // told once the batch that holds it is written, never before.
        let flipped = false;
        const note = (id: string, entry: HeardFrenchEntry) => {
            heard[id] = entry;
            pending[id] = entry;
            unwritten++;
        };
        let changed = false;
        let told = this.deps.now();
        // The worker says `true` when the titles shown changed (its row of
        // them was written again): the screens are then told. Nothing is
        // written for an account gone, nor an empty batch.
        const writeBatch = async () => {
            if (gone || unwritten === 0) return;
            const entries = Object.entries(pending);
            const shownOtherwise = flipped;
            pending = {};
            unwritten = 0;
            flipped = false;
            if (
                (await this.deps.writeHeard(account.playlistId, entries)) ===
                true
            )
                changed = true;
            // Nothing changed, or the account is gone (deleted another way
            // than the signal says): which one, the worker is asked.
            else if (!(await this.deps.accountExists(account.playlistId)))
                gone = true;
            if (shownOtherwise) changed = true;
            if (
                changed &&
                this.deps.now() - told >= FRENCH_AUDIO_TELL_EVERY_MS
            ) {
                this.deps.notifyChanged();
                changed = false;
                told = this.deps.now();
            }
        };
        // 3R-ECOUTE-DEUX-FICHES: one batch at a time. One asked while
        // another is written follows it, with all noted until it starts.
        let writing: Promise<void> | null = null;
        let wanted = false;
        const writeAll = async () => {
            try {
                while (wanted) {
                    wanted = false;
                    await writeBatch();
                }
            } finally {
                writing = null;
            }
        };
        const write = (): Promise<void> => {
            wanted = true;
            writing ??= writeAll();
            return writing;
        };

        // 1. A name that says French shows at once (not read yet: t = 0).
        let named = false;
        for (const candidate of account.candidates) {
            if (candidate.step !== 1) continue;
            const id = heardFrenchKey(candidate.type, candidate.xtreamId);
            const entry = heard[id];
            if (entry && entry.n === candidate.title) continue;
            note(id, { f: true, v: 'unknown', n: candidate.title, t: 0 });
            named = true;
        }
        if (named) {
            await write();
            this.deps.notifyChanged();
            // Told already: the end tells again only for what follows.
            changed = false;
        }

        // 2. The sheets (3R-ECOUTE-DEUX-FICHES, C325 c): each lane takes the
        // next one nobody took and pauses after each of its own. From the
        // first failure on, one sheet at a time to the end of the pass: a
        // lane takes one only while no other is between taking its sheet
        // and the end of its pause (`busy`), else it stops.
        let openedCategory = false;
        let failures = 0;
        let width = FRENCH_AUDIO_LANES;
        let busy = 0;
        let next = 0;
        // Five failures in a row, or a lane that threw: no sheet more.
        let ended = false;
        const candidates = account.candidates;
        const userAgent = account.userAgent || XTREAM_CLIENT_USER_AGENT;
        const mayTake = () =>
            !ended &&
            !gone &&
            this.active() &&
            busy < width &&
            next < candidates.length;
        const readOne = async (candidate: FrenchAudioCandidate) => {
            let sheet: unknown;
            try {
                sheet = await this.deps.readSheet(
                    sheetUrl(account, candidate),
                    userAgent
                );
                failures = 0;
            } catch {
                width = 1;
                if (++failures >= FRENCH_AUDIO_MAX_FAILURES) {
                    ended = true;
                    return;
                }
                await this.deps.sleep(FRENCH_AUDIO_PAUSE_MS);
                return;
            }
            const id = heardFrenchKey(candidate.type, candidate.xtreamId);
            const verdict = frenchAudioVerdict(
                sheetAudio(sheet, candidate.type)
            );
            const shown = shownAsFrench(verdict, candidate.step === 1);
            const likely =
                !shown &&
                verdict === 'unknown' &&
                (sheetSaysFrenchSpoken(sheet) ||
                    (await this.ofFrenchOrigin(candidate.type, sheet)));
            if ((heard[id]?.f ?? false) !== shown) flipped = true;
            note(id, {
                f: shown,
                v: verdict,
                n: candidate.title,
                t: this.deps.now(),
                ...(likely ? { likely } : {}),
            });
            if (verdict === 'french' && candidate.step === 3)
                openedCategory = true;
            if (unwritten >= FRENCH_AUDIO_WRITE_EVERY) await write();
            await this.deps.sleep(FRENCH_AUDIO_PAUSE_MS);
        };
        const lane = async () => {
            for (;;) {
                if (!mayTake() || (await goneSince())) return;
                // A deletion signalled during the wait: asked first.
                if (checking || this.removals !== checked) continue;
                // Asked again after the wait: the other lane may have taken
                // the last sheet, failed or ended the pass meanwhile.
                if (!mayTake()) return;
                const candidate = candidates[next++];
                busy++;
                try {
                    await readOne(candidate);
                } finally {
                    busy--;
                }
            }
        };
        const lanes = Array.from({ length: FRENCH_AUDIO_LANES }, () =>
            lane().catch((error: unknown) => {
                // A lane that threw: the other takes no sheet more, then
                // the pass fails as it did with one lane.
                ended = true;
                throw error;
            })
        );
        for (const result of await Promise.allSettled(lanes))
            if (result.status === 'rejected') throw result.reason;
        if (unwritten > 0 && !(await goneSince())) await write();
        if (gone) return { openedCategory: false, changed: false };
        return { openedCategory, changed };
    }
}
