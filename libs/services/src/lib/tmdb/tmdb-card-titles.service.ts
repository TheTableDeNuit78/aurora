import {
    DestroyRef,
    type EnvironmentProviders,
    Injectable,
    effect,
    inject,
    provideAppInitializer,
    signal,
    untracked,
} from '@angular/core';
import {
    CARD_TITLE_LANGUAGE,
    phoneApp,
    setCardTitleTranslator,
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import { TmdbApiError } from '@iptvnator/shared/tmdb';
import { PHONE_CALM } from '../phone-calm';
import type { PhoneCardNames } from './phone-card-names';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCardNamesTick } from './tmdb-card-names-tick';
import { lookUpCardPosters } from './tmdb-card-poster-lookup';
import { TmdbCardPostersService } from './tmdb-card-posters.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import {
    type CardPostersBridge,
    type CardTitlesBridge,
    desktopCardTitles,
} from './tmdb-card-titles-bridge';
import {
    type CardNamesLent,
    passAsking,
    passSheets,
} from './tmdb-card-title-pass';
import {
    readProviderPosters,
    readUnnamedCardTitles,
} from './tmdb-card-title-copies';
import type { sheetNameFollower } from './tmdb-sheet-name-follower';
import { onTmdbSheetName } from './tmdb-sheet-names';
import {
    followTitleChoice,
    onTmdbTitleChoice,
    originalOf,
    titlesFollowingChoice,
    type TmdbTitleChoiceSaved,
} from './tmdb-title-choice';

// The cards' TMDB posters (C161 c), exported with the pass that lends them.
export * from './tmdb-card-posters.service';

/** Titles asked of the worker at a time; their verdicts written together. */
export const CARD_TITLE_BATCH = 200;
/** Verdicts written per IPC call, so the cards rename as the pass goes. */
const WRITE_EVERY = 25;
/** Between two TMDB requests: a gentle pace, never a burst (non vérifié : the rate TMDB takes). */
const PAUSE_MS = 120;
/** The failures in a row that end a pass; the next one starts in an hour. */
const FAILURES_TO_STOP = 5;
const HOUR_MS = 60 * 60 * 1000;
const FIRST_PASS_DEFAULT_MS = 60_000;
/** TMDB switched on, or the app put in French, after the first pass: soon. */
const SWITCHED_ON_MS = 2_000;
/** After the last of an account's imports (films, then series), not between them. */
const AFTER_IMPORT_MS = 10_000;

/**
 * C144 a (Hugo, 25 Nov 2026 at 16:01: « tout les trucs dans RÉCEMMENT AJOUTER
 * [FR] vont avec les titres francais peut importe si c'est vrai » ; 16:22:
 * « C144A »): every film and series the app shows wears TMDB's French name
 * once TMDB knows the same title and the same year (`resolveCardTitle`).
 *
 * On the desktop app, TMDB on, the app in French (the phone app without a PC:
 * the cards it draws, by the same rules, `PhoneCardNames`). At start it reads the
 * names already learnt and installs them as the cards' translator
 * (`setCardTitleTranslator`, a signal: each card renames itself). A minute
 * later (no competing with the catalog's first reads), then every hour, it
 * asks the worker for the shown titles without a fresh verdict, the most
 * recently added first, and asks TMDB for each in turn, one request at a
 * time; the verdicts are written every 25, and the cards follow. 401 (the key
 * refused) or 5 failures in a row end the pass; 429 waits as TMDB says.
 * TMDB switched on or the app put in French later: a pass 2 s after, not an
 * hour; a film or series import that ends: 10 s after (an account added or
 * refreshed). Off in the Electron e2e runs, as the French-sound listening.
 * « Vider le cache TMDB » takes the names at once
 * (`TmdbCacheService.clears`).
 *
 * C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): each confident match's
 * poster is written beside its name, and lent to the cards left on their
 * letters (`TmdbCardPostersService`); a title matched before posters were
 * kept is asked once by its TMDB number, nothing appended.
 *
 * C204 d (C312 b): a title's TMDB choice, made on a sheet, comes before the
 * search (`askCardTitle`), and its cards follow it as soon as it is saved
 * (`followTitleChoice`).
 */
@Injectable({ providedIn: 'root' })
export class TmdbCardTitlesService {
    private readonly runtime = inject(TmdbRuntimeService);
    private readonly api = inject(TmdbApiService);
    private readonly cache = inject(TmdbCacheService);
    private readonly posters = inject(TmdbCardPostersService);
    private readonly tick = inject(TmdbCardNamesTick);
    private readonly calm = inject(PHONE_CALM);
    /** The phone app without a PC (4.32): the cards it draws, named. */
    private phone: PhoneCardNames | null = null;

    /** Provider's name → TMDB's French name, as written in the database. */
    readonly names = signal<ReadonlyMap<string, string>>(new Map());
    /**
     * C338 a (« Fin de passe »): a name worn was added, changed or taken away
     * since the grids last sorted; they sort again at the pass's end, once.
     */
    private namesMoved = false;
    /** Whether the cards wore their names when the grids last sorted. */
    private sortedShown: boolean;
    private started = false;
    private running = false;
    private stopped = false;
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** The first pass's minute is over: a switch-on asks at once. */
    private firstPassDue = false;
    private wasShown = false;
    private leaveKicks: (() => void) | null = null;
    private leaveChoices: (() => void) | null = null;
    private leaveSheetNames: (() => void) | null = null;
    /** C204 d: the last choice's following; the next one writes after it. */
    private followed: Promise<void> = Promise.resolve();

    constructor() {
        this.sortedShown = untracked(() => this.shown());
        effect(() => {
            if (this.cache.clears() === 0) return;
            untracked(() => {
                this.phone?.forget();
                this.names.set(new Map());
                this.posters.forget();
                this.retitle();
            });
        });
        effect(() => {
            const shown = this.shown();
            untracked(() => {
                if (shown && !this.wasShown && this.firstPassDue) {
                    this.schedule(SWITCHED_ON_MS);
                }
                this.wasShown = shown;
                // TMDB or the language switched: the names come or go.
                if (shown !== this.sortedShown) this.retitle();
            });
        });
        inject(DestroyRef).onDestroy(() => this.stop());
    }

    /**
     * C338 a: the Films and Séries grids sort again on the names worn now
     * (C337 a) — never at each packet of a pass. Not on the web: no names.
     */
    private retitle(): void {
        if (!this.started) return;
        this.namesMoved = false;
        this.sortedShown = this.shown();
        this.tick.bump();
    }

    private get bridge(): CardTitlesBridge | null {
        return this.phone ?? desktopCardTitles();
    }

    /** True while the cards may wear the names: TMDB on, the app in French. */
    private shown(): boolean {
        return (
            this.runtime.isEnabled() &&
            this.runtime.language() === CARD_TITLE_LANGUAGE
        );
    }

    /** Once, at the app's start (`provideTmdbCardTitles`). */
    start(): void {
        const { bridge } = this;
        if (bridge) this.startWith(bridge);
        else if (phoneApp())
            this.startOnPhone().catch((error) =>
                console.warn('[4.32] card names not started:', error)
            );
    }

    private async startOnPhone(): Promise<void> {
        const { PhoneCardNames } = await import('./phone-card-names');
        if (this.stopped || this.phone) return;
        const phone = new PhoneCardNames(this.cache, this.calm);
        this.phone = phone;
        this.startWith(phone);
        this.posters.followDrawn((card) => phone.drawn(card));
    }

    private startWith(bridge: CardTitlesBridge): void {
        if (this.started) return;
        this.started = true;
        setCardTitleTranslator((title) =>
            this.shown() ? this.names().get(title) : null
        );
        const lent = this.lent(bridge);
        // An older main without the call: the cards keep their letters.
        if (bridge.dbGetTmdbCardPosters) {
            const posterBridge = bridge as CardPostersBridge;
            const asking = {
                api: this.api,
                apiKey: () => this.runtime.apiKey(),
                pauseMs: PAUSE_MS,
            };
            this.posters.install({
                enabled: () => this.shown(),
                lookUp: (titles, heard) =>
                    lookUpCardPosters(
                        posterBridge,
                        titles,
                        heard,
                        asking,
                        lent
                    ),
            });
        }
        void this.reload(bridge);
        // C204 d: even in the e2e runs, where no pass starts.
        this.leaveChoices = onTmdbTitleChoice((saved) => {
            this.followed = this.follow(bridge, saved, this.followed);
        });
        // C419 A: a sheet's French name, for its match's unnamed cards; its
        // follower loads with the first sheet heard, not at the app's start
        // (a chunk that does not load: the next sheet heard tries again).
        let fromSheet: Promise<ReturnType<typeof sheetNameFollower>> | null =
            null;
        this.leaveSheetNames = onTmdbSheetName((heard) => {
            fromSheet ??= import('./tmdb-sheet-name-follower').then((module) =>
                module.sheetNameFollower(
                    // The phone's is a method of its own object.
                    bridge.dbGetTmdbCardTitlesOfMatch?.bind(bridge),
                    lent
                )
            );
            const before = this.followed;
            this.followed = fromSheet.then(
                (follow) => follow(heard, before),
                () => {
                    fromSheet = null;
                    return before;
                }
            );
        });
        // A value the preload read (R3: no IPC before the first card); an
        // older main, or a value that is no number: the minute.
        const given = bridge.tmdbCardTitlesStartMs;
        const delay =
            typeof given === 'number' && Number.isFinite(given)
                ? given
                : FIRST_PASS_DEFAULT_MS;
        // -1: the Electron e2e runs, where a pass would rename the cards
        // another test reads; the names already learnt still show.
        if (delay < 0 || this.stopped) return;
        this.schedule(delay);
        this.leaveKicks =
            bridge.onTmdbCardTitlesKick?.(() => {
                if (this.firstPassDue && this.shown())
                    this.schedule(bridge.afterKickMs ?? AFTER_IMPORT_MS);
            }) ?? null;
    }

    stop(): void {
        this.stopped = true;
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.leaveKicks?.();
        this.leaveKicks = null;
        this.leaveChoices?.();
        this.leaveChoices = null;
        this.leaveSheetNames?.();
        this.leaveSheetNames = null;
        setCardTitleTranslator(null);
        this.posters.install(null);
    }

    private schedule(delayMs: number): void {
        if (this.stopped) return;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            this.timer = null;
            this.firstPassDue = true;
            void this.pass().finally(() => this.schedule(HOUR_MS));
        }, delayMs);
    }

    private async reload(bridge: CardTitlesBridge): Promise<void> {
        try {
            const rows = await bridge.dbGetTmdbCardTitles(CARD_TITLE_LANGUAGE);
            this.names.set(new Map(rows));
            this.retitle();
        } catch (error) {
            console.warn('[S1-7] card titles unread:', error);
        }
    }

    /**
     * One pass: batches of shown titles without a fresh verdict, until none is
     * left, a stop, or the app leaves French or TMDB. Never two at once.
     */
    async pass(): Promise<{ asked: number; named: number }> {
        const bridge = this.bridge;
        const tally = { asked: 0, named: 0 };
        if (this.running || !bridge) return tally;
        this.running = true;
        try {
            let failures = 0;
            // C204 c: no TMDB request, no sheet once the pass is unwanted.
            const asking = passAsking(
                this.api,
                () => this.runtime.apiKey(),
                bridge,
                () => !this.stopped && this.shown()
            );
            while (asking.wanted()) {
                const batch = await bridge.dbGetTmdbCardTitleCandidates(
                    CARD_TITLE_LANGUAGE,
                    CARD_TITLE_BATCH
                );
                if (batch.length === 0) break;
                const outcome = await this.askBatch(
                    bridge,
                    batch,
                    failures,
                    asking
                );
                tally.asked += outcome.asked;
                tally.named += outcome.named;
                failures = outcome.failures;
                if (outcome.end || outcome.asked === 0) break;
            }
        } catch (error) {
            console.warn('[S1-7] card titles pass stopped:', error);
        } finally {
            this.running = false;
            // C338 a: once, at its end — even broken off —, not per packet.
            if (this.namesMoved && !bridge.keepsOrder) this.retitle();
        }
        return tally;
    }

    private async askBatch(
        bridge: CardTitlesBridge,
        batch: readonly TmdbCardTitleCandidate[],
        failuresBefore: number,
        asking: ReturnType<typeof passAsking>
    ): Promise<{
        asked: number;
        named: number;
        failures: number;
        end: boolean;
    }> {
        let failures = failuresBefore;
        let asked = 0;
        let named = 0;
        let pending: TmdbCardTitleVerdict[] = [];
        const flush = async () => {
            if (pending.length === 0) return;
            const written = pending;
            pending = [];
            await this.write(bridge, written);
        };
        const ended = () => ({ asked, named, failures, end: true });
        try {
            for (const candidate of batch) {
                if (!asking.wanted()) return ended();
                try {
                    const verdict = await asking.card(candidate);
                    // C204 c: a card ended after a stop is not written.
                    if (!asking.wanted()) return ended();
                    failures = 0;
                    asked += 1;
                    if (verdict.title) named += 1;
                    pending.push({
                        title: candidate.title,
                        type: candidate.type,
                        tmdbId: verdict.tmdbId,
                        name: verdict.title,
                        poster: verdict.poster,
                        ...originalOf(verdict),
                    });
                    if (pending.length >= WRITE_EVERY) await flush();
                } catch (error) {
                    if (!asking.wanted()) return ended();
                    if (error instanceof TmdbApiError && error.status === 401) {
                        return { asked, named, failures, end: true };
                    }
                    failures += 1;
                    if (failures >= FAILURES_TO_STOP) {
                        return { asked, named, failures, end: true };
                    }
                    await wait(
                        error instanceof TmdbApiError && error.status === 429
                            ? 10_000
                            : PAUSE_MS * 10
                    );
                    continue;
                }
                await wait(bridge.pauseMs ?? PAUSE_MS);
            }
            return { asked, named, failures, end: false };
        } finally {
            await flush();
        }
    }

    /**
     * Verdicts written together; the cards' names and posters follow. A
     * verdict without a name takes the one shown away, as the database's row
     * does (C204 d: « Données du fournisseur » chosen over a TMDB name).
     * True when a name worn was added, changed or taken away (C338 a).
     */
    private async write(
        bridge: CardTitlesBridge,
        verdicts: readonly TmdbCardTitleVerdict[]
    ): Promise<boolean> {
        await bridge.dbSetTmdbCardTitles(CARD_TITLE_LANGUAGE, [...verdicts]);
        const next = new Map(this.names());
        let moved = false;
        for (const verdict of verdicts) {
            const worn = next.get(verdict.title);
            if (verdict.name) next.set(verdict.title, verdict.name);
            else next.delete(verdict.title);
            if (next.get(verdict.title) !== worn) moved = true;
        }
        this.names.set(next);
        this.posters.heard(verdicts);
        if (moved) this.namesMoved = true;
        return moved;
    }

    /**
     * C204 d: a choice saved on a sheet, its cards renamed at once — TMDB on,
     * the app in French; a failure leaves them to the pass, which reads the
     * choice first.
     */
    private async follow(
        bridge: CardTitlesBridge,
        saved: TmdbTitleChoiceSaved,
        before: Promise<void>
    ): Promise<void> {
        if (this.stopped || !this.shown()) return before;
        try {
            // The copies TMDB left without a name follow too (C204 d).
            const unnamed = await readUnnamedCardTitles(
                bridge,
                saved.mediaType
            );
            if (this.stopped || !this.shown()) return before;
            const named = [...this.names().keys(), ...unnamed];
            const titles = titlesFollowingChoice(saved, named);
            // « Automatique »: the provider's posters part namesakes.
            const posters =
                saved.choice === null
                    ? await readProviderPosters(bridge, saved.mediaType, titles)
                    : undefined;
            if (this.stopped || !this.shown()) return before;
            const verdicts = await followTitleChoice(
                saved,
                this.api,
                this.runtime.apiKey(),
                titles,
                posters,
                passSheets(bridge, () => !this.stopped && this.shown())
            );
            // Written in the order of the choices: the last one made wins.
            await before;
            if (verdicts.length > 0 && (await this.write(bridge, verdicts)))
                this.retitle();
        } catch (error) {
            console.warn('[C204 d] card titles not followed:', error);
            // A failed choice still ends after the one before it: a later
            // choice never writes before an earlier one.
            await before;
        }
    }

    /**
     * What the posters asked by number (C161 c, `lookUpCardPosters`) and a
     * sheet's French name (C419 A, `sheetNameFollower`) borrow: the cards'
     * state, and the writing their names and the grids follow.
     */
    private lent(bridge: CardTitlesBridge): CardNamesLent {
        return {
            live: () => !this.stopped && this.shown(),
            worn: (title) => this.names().has(title),
            // Both borrowers write only verdicts they have (never `[]`).
            write: async (verdicts) => {
                const moved = await this.write(bridge, verdicts);
                if (moved && !bridge.keepsOrder) this.retitle();
            },
        };
    }
}

/** At the app's start: the names read, the first pass a minute later. */
export function provideTmdbCardTitles(): EnvironmentProviders {
    return provideAppInitializer(() => {
        inject(TmdbCardTitlesService).start();
    });
}

function wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
