import { inject, Injectable } from '@angular/core';
import { TmdbEnrichmentService } from '@iptvnator/services';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import {
    createXtreamDetailsAnswerCache,
    xtreamDetailsAnswerKey,
    type XtreamDetailsAnswers,
    type XtreamDetailsFailure,
} from './xtream-details-request-guard';
import {
    keptOnDisk,
    parseXtreamDetailsAnswerKey,
    restoreKeptValues,
} from './xtream-kept-sheets-disk';
import {
    XTREAM_SHEET_ANSWERS_AHEAD_CHARS,
    XTREAM_SHEETS_AHEAD,
    sheetsAheadView,
    withSheetsAhead,
} from './xtream-sheets-ahead';
import { createSheetsAheadHabits } from './xtream-sheets-ahead-habits';
import { createXtreamTmdbMergeKeeper } from './xtream-tmdb-kept-merges';

type VodDetailsHelpers = typeof import('./xtream-details-request');

/**
 * C145 d2: how long an opening waits for the TMDB merge of a sheet asked
 * ahead, once its provider answer is here — TMDB came 30 to 176 ms after the
 * provider on the 6 sheets measured on 25 Nov 2026 at 21:14 (a copy of the
 * user's profile, his provider).
 * Past it, the sheet is drawn with the provider's answer, as a first opening.
 */
export const XTREAM_SHEET_AHEAD_MERGE_WAIT_MS = 300;

/**
 * C145 d2: a provider answer asked ahead this long ago at most is drawn
 * without being asked again in silence — a choice, not a measure: what the
 * provider lists does not change between a hover and its click.
 */
export const XTREAM_SHEET_AHEAD_FRESH_MS = 60_000;

/**
 * 3R-FICHE-FOURNISSEUR-FIGE-60-S-F5 (Hugo, 19 Dec 2026 at 21:35: « ton point 3
 * go »): an opening that waited this long for a sheet asked ahead, its provider
 * giving no answer at all ({@link gaveNoAnswer}), takes its failure as its own.
 * Such a provider runs out of the 30 s of `xtream.events.ts`: asked again from
 * scratch, the sheet kept its grey places for 30 s more (69 runs, 59,989 to
 * 60,470 ms). Any other failure is asked again at once, as before: a quick one
 * (a refused connection) costs little; one the provider answered (a 503 that
 * took 6 s) may work, and its sheet would not ask again by itself
 * (`detail-failure-watch.ts`); and a card clicked 1 s before its 30 s hover
 * ran out has waited for nothing yet. A choice, not a measure.
 */
export const XTREAM_SHEET_AHEAD_SLOW_FAILURE_MS = 5_000;

/**
 * The words of a request that ran out of time: axios's (the connection let in,
 * then nothing), the system's, the PC's proxy on the phone
 * (`Bad Gateway (ECONNABORTED)`) — and the desktop's when no connection was
 * ever let in (`HOST_UNREACHABLE_MESSAGE`: copied, the spec ties the two; its
 * module must stay off the startup path).
 */
const NO_ANSWER =
    /\btimeout of \d+ms exceeded\b|\b(?:ETIMEDOUT|ECONNABORTED)\b|\bdid not let any connection in\b/;

/** Whether nothing answered: the provider, or the phone's PC (status 0). */
function gaveNoAnswer(error: unknown): boolean {
    const { message, status } = (error ?? {}) as {
        readonly message?: unknown;
        readonly status?: unknown;
    };
    return (
        status === 0 || (typeof message === 'string' && NO_ANSWER.test(message))
    );
}

interface SheetAskedAhead {
    /** Settles with the answer, or with why it did not come. */
    readonly answered: Promise<XtreamDetailsFailure | undefined>;
    readonly whole: Promise<void>;
    /** When it was asked (`performance.now()`), C156 b. */
    readonly at: number;
}

/**
 * C145 d1 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): the sheets opened before — the provider's answers and their TMDB
 * merges — kept for the session and on disk, so one opened again, even after
 * a restart, is drawn whole in its first frame. A playlist's kept sheets are
 * read back once a session, after its catalog; a sheet opened while they are
 * read waits for them instead of being drawn piece by piece.
 */
@Injectable({ providedIn: 'root' })
export class XtreamKeptSheets {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly tmdb = inject(TmdbEnrichmentService);
    private readonly logger = createLogger('XtreamKeptSheets');
    private readonly keep = this.dataSource.keepDetailAnswer?.bind(
        this.dataSource
    );
    private readonly inSession = createXtreamDetailsAnswerCache();
    private readonly onDisk = keptOnDisk(this.inSession, this.keep, 'answer');
    private readonly aheadAnswers = createXtreamDetailsAnswerCache(
        XTREAM_SHEETS_AHEAD,
        XTREAM_SHEET_ANSWERS_AHEAD_CHARS
    );
    private readonly reading = new Map<string, Promise<void>>();
    private readonly read = new Set<string>();
    private readonly askedAhead = new Map<string, SheetAskedAhead>();
    private readonly answeredAheadAt = new Map<string, number>();
    private readonly habits = createSheetsAheadHabits();
    private vodDetailsHelpers: VodDetailsHelpers | undefined;

    /**
     * The provider's answers, each change also kept on disk; one asked ahead
     * (C145 d2) joins them when its sheet opens.
     */
    readonly answers: XtreamDetailsAnswers = Object.assign(
        withSheetsAhead(this.onDisk, this.aheadAnswers),
        {
            ready: (key: string) => this.ready(key),
            fresh: (key: string) => this.fresh(key),
        }
    );
    /** The answers as a sheet asked ahead reads and keeps them (C145 d2). */
    readonly answersAhead = sheetsAheadView(this.onDisk, this.aheadAnswers);
    /** Each sheet's last TMDB merge, drawn with its provider answer. */
    readonly tmdbSheet = createXtreamTmdbMergeKeeper(this.tmdb, this.keep);

    /** The film sheet's code; a kept film answer implies it is here. */
    vodHelpers(): VodDetailsHelpers | undefined {
        return this.vodDetailsHelpers;
    }

    /** A film's fresher playback source, under its kept sheet on screen. */
    applyNewerVodSource(
        ...args: Parameters<
            VodDetailsHelpers['applyNewerXtreamVodPlaybackSource']
        >
    ): void {
        this.vodDetailsHelpers?.applyNewerXtreamVodPlaybackSource(...args);
    }

    async loadVodHelpers(): Promise<VodDetailsHelpers> {
        return (this.vodDetailsHelpers ??=
            await import('./xtream-details-request'));
    }

    /** Reads the playlist's kept sheets back, once a session; never rejects. */
    restore(playlistId: string): Promise<void> {
        let reading = this.reading.get(playlistId);
        if (!reading) {
            reading = this.readBack(playlistId)
                .catch((error) =>
                    this.logger.warn('Kept sheets unavailable', error)
                )
                .finally(() => this.read.add(playlistId));
            this.reading.set(playlistId, reading);
        }
        return reading;
    }

    /**
     * While the sheet's playlist is not read back yet, its reading. Nothing to
     * wait for in the page: it hears of each answer (`keepDetailAnswer`), and
     * keeps none.
     */
    restored(key: string): Promise<void> | undefined {
        const playlistId = parseXtreamDetailsAnswerKey(key)?.playlistId;
        if (
            !playlistId ||
            !this.dataSource.getKeptDetailAnswers ||
            this.read.has(playlistId)
        )
            return undefined;
        return this.restore(playlistId);
    }

    /**
     * C145 d2: the sheet `key` is being asked ahead — `answered` once its
     * provider answer is kept, `whole` once its TMDB merge is too. Opened
     * meanwhile, it waits for them instead of asking both again — and takes
     * their failure as its own when it waited long for no answer
     * (`XTREAM_SHEET_AHEAD_SLOW_FAILURE_MS`).
     */
    askingAhead(
        key: string,
        answered: Promise<unknown>,
        whole: Promise<unknown>
    ): void {
        const at = performance.now();
        const asked: SheetAskedAhead = {
            answered: answered.then(
                () => undefined,
                (error: unknown) => ({ error })
            ),
            whole: whole.then(
                () => undefined,
                () => undefined
            ),
            at,
        };
        this.askedAhead.set(key, asked);
        // An answer kept already, only its merge is asked: no habit of the
        // provider's.
        if (this.answersAhead.peek(key) === undefined)
            void whole.then(
                () => this.habits.took(key, performance.now() - at),
                () => undefined
            );
        void asked.whole.then(() => {
            if (this.askedAhead.get(key) === asked) this.askedAhead.delete(key);
        });
    }

    /** C145 d2: keeps the provider answer of a sheet asked ahead just now. */
    keepAnswerAhead(key: string, answer: string): void {
        this.answersAhead.set(key, answer);
        const at = this.answeredAheadAt;
        at.delete(key);
        at.set(key, Date.now());
        for (const oldest of at.keys()) {
            if (at.size <= XTREAM_SHEETS_AHEAD) break;
            at.delete(oldest);
        }
    }

    /**
     * H26 4-9, C156 b (Hugo, 27 Nov 2026 at 12:45: « Le choix 156 B »): while
     * the sheet is asked ahead since before `pressedAt` — its card hovered or
     * framed before the button went down —, what its opening will wait for
     * to draw it whole (`ready`); undefined otherwise: a sheet asked only by
     * the press has no chance to come in time, and opens as before. Neither
     * has one still unanswered when none of the account's last ones was ever
     * whole that soon — `within` ms from now, the most the opening waits.
     */
    askedAheadWait(
        kind: 'series' | 'vod',
        playlistId: string,
        id: string,
        pressedAt: number,
        within: number
    ): Promise<unknown> | undefined {
        const key = xtreamDetailsAnswerKey(kind, playlistId, id);
        const asked = this.askedAhead.get(key);
        if (!asked || asked.at >= pressedAt) return undefined;
        const tooLate =
            this.answersAhead.peek(key) === undefined &&
            this.habits.alwaysLongerThan(
                key,
                performance.now() - asked.at + within
            );
        return tooLate ? undefined : this.ready(key);
    }

    /**
     * 5-FILMS-COPIER-LIEN-DEJA-SU-F4: the provider's answer of a sheet asked
     * ahead just now, waited for while it is on its way, its TMDB merge not —
     * « Copier le lien » of a hovered card asked the provider a second time.
     * Undefined when none came, or past `XTREAM_SHEET_AHEAD_FRESH_MS`: the
     * caller asks. Its opening after it still finds it fresh. Rejects with the
     * failure an opening would take as its own (`slowFailure`).
     */
    async answerJustAhead(
        kind: 'series' | 'vod',
        playlistId: string,
        id: string | number
    ): Promise<string | undefined> {
        const key = xtreamDetailsAnswerKey(kind, playlistId, id);
        const asked = this.askedAhead.get(key);
        const failed =
            asked && (await this.slowFailure(asked, performance.now()));
        if (failed) throw failed.error;
        return this.answeredLately(key)
            ? this.answersAhead.peek(key)
            : undefined;
    }

    private answeredLately(key: string): boolean {
        const at = this.answeredAheadAt.get(key);
        return (
            at !== undefined && Date.now() - at < XTREAM_SHEET_AHEAD_FRESH_MS
        );
    }

    /** Was the sheet's answer asked ahead just now? Told once. */
    private fresh(key: string): boolean {
        const lately = this.answeredLately(key);
        this.answeredAheadAt.delete(key);
        return lately;
    }

    /**
     * Why a sheet asked ahead did not come, when nothing answered and it was
     * waited for since long (`XTREAM_SHEET_AHEAD_SLOW_FAILURE_MS`).
     */
    private async slowFailure(
        asked: SheetAskedAhead,
        since: number
    ): Promise<XtreamDetailsFailure | undefined> {
        const failed = await asked.answered;
        return failed &&
            gaveNoAnswer(failed.error) &&
            performance.now() - since >= XTREAM_SHEET_AHEAD_SLOW_FAILURE_MS
            ? failed
            : undefined;
    }

    /**
     * What an opening of the sheet waits for: its playlist read back, then a
     * sheet asked ahead — its answer, then its merge for at most
     * `XTREAM_SHEET_AHEAD_MERGE_WAIT_MS` more (C145 d2), or its failure
     * (`XTREAM_SHEET_AHEAD_SLOW_FAILURE_MS`).
     */
    private ready(
        key: string
    ): Promise<XtreamDetailsFailure | undefined> | undefined {
        const restoring = this.restored(key)?.then(() => undefined);
        const asked = this.askedAhead.get(key);
        if (!asked) return restoring;
        const openedAt = performance.now();
        const wait = async () => {
            const failed = await this.slowFailure(asked, openedAt);
            if (failed) return failed;
            await Promise.race([
                asked.whole,
                new Promise<void>((done) =>
                    setTimeout(done, XTREAM_SHEET_AHEAD_MERGE_WAIT_MS)
                ),
            ]);
            return undefined;
        };
        return restoring ? restoring.then(wait) : wait();
    }

    private async readBack(playlistId: string): Promise<void> {
        const rows = await this.dataSource.getKeptDetailAnswers?.(playlistId);
        if (!rows?.length) return;
        if (rows.some((row) => row.kind === 'vod')) await this.loadVodHelpers();
        restoreKeptValues(
            this.inSession,
            rows,
            (row) => xtreamDetailsAnswerKey(row.kind, playlistId, row.itemId),
            (row) => row.answer
        );
        if (!this.tmdb.isEnabled() || !rows.some((row) => row.merge)) return;
        const matches = await this.tmdb.getMatches?.();
        if (matches) this.tmdbSheet.restore(playlistId, rows, matches);
    }
}
