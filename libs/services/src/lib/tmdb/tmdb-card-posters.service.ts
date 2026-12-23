import { Injectable, signal } from '@angular/core';
import {
    phoneApp,
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';

/** The size a card asks of TMDB: its twins' (C160 b, `PosterTwins`). */
export const TMDB_CARD_POSTER_BASE = 'https://image.tmdb.org/t/p/w500';
/** TMDB's own file on a provider's row: it parts namesakes (S2-17). */
const TMDB_POSTER = /^https?:\/\/image\.tmdb\.org\/t\/p\//;
/** The most titles asked of the worker in one call. */
const ASKED_AT_ONCE = 200;

/** A title's poster, as TMDB's file path (« /abc.jpg »), or null: none. */
export type TmdbCardPosterHeard = readonly [
    TmdbCardTitleCandidate,
    string | null,
];

/** What the background pass lends the cards (`TmdbCardTitlesService.start`). */
export interface TmdbCardPosterSource {
    /** TMDB on: no TMDB poster otherwise. */
    readonly enabled: () => boolean;
    /**
     * The posters of `titles`, told through `heard` as they are known — at
     * once those the database holds, later those TMDB is asked for. A title
     * left untold (never judged by the pass) waits for the pass's verdict.
     */
    readonly lookUp: (
        titles: readonly TmdbCardTitleCandidate[],
        heard: (posters: readonly TmdbCardPosterHeard[]) => void
    ) => Promise<void>;
}

function keyOf(type: 'movie' | 'series', title: string): string {
    return `${type}\n${title}`;
}

/**
 * C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): the poster of a film or
 * series card left on its letters — its own address and its TMDB twin both
 * broken, or none —, from TMDB's answer to the French-names pass (C144 a),
 * which keeps the poster of a confident match beside its name.
 *
 * Asked only by such a card, once a session, every card asking in the same
 * moment in one call to the worker; the cards follow the answers (a signal).
 * Nothing on the web, nothing until the pass lends its source, nothing with
 * TMDB off. « Vider le cache TMDB » takes them all (`forget`).
 */
@Injectable({ providedIn: 'root' })
export class TmdbCardPostersService {
    private readonly known = signal<ReadonlyMap<string, string | null>>(
        new Map()
    );
    private readonly asked = new Set<string>();
    private waiting: TmdbCardTitleCandidate[] = [];
    private source: TmdbCardPosterSource | null = null;
    /** A signal: a card drawn before the phone's names start follows it. */
    private readonly phone = signal<
        ((card: TmdbCardTitleCandidate) => void) | null
    >(null);
    /** Each `forget` starts a new one: an answer asked before is dropped. */
    private generation = 0;

    install(source: TmdbCardPosterSource | null): void {
        this.source = source;
        this.forget();
    }

    /** The phone app without a PC (4.32) asks for the cards it draws. */
    followDrawn(ask: (card: TmdbCardTitleCandidate) => void): void {
        this.phone.set(ask);
    }

    /**
     * A film's or a series' card is drawn, `poster` its provider's address.
     * Nothing on the PC, which asks for its whole catalog.
     */
    drawn(
        title: string | null | undefined,
        type: 'movie' | 'series',
        poster: string | null | undefined
    ): void {
        if (!phoneApp()) return;
        const ask = this.phone();
        if (!ask || !title) return;
        const providerPoster =
            poster && TMDB_POSTER.test(poster) ? poster : null;
        ask({ title, type, providerPoster });
    }

    /**
     * The TMDB poster of a card whose own addresses all broke, or undefined:
     * not known yet (asked in the background, once), or none.
     */
    posterOf(
        title: string | null | undefined,
        type: 'movie' | 'series'
    ): string | undefined {
        // Read first: a card drawn before the pass lends its source follows
        // it (`install` renews `known`).
        const known = this.known();
        const source = this.source;
        if (!source || !title || !source.enabled()) return undefined;
        const key = keyOf(type, title);
        if (known.has(key)) {
            const path = known.get(key);
            return path ? `${TMDB_CARD_POSTER_BASE}${path}` : undefined;
        }
        if (!this.asked.has(key)) {
            this.asked.add(key);
            this.waiting.push({ title, type });
            // Read during a render: asked after it, all such cards at once.
            if (this.waiting.length === 1) queueMicrotask(() => this.ask());
        }
        return undefined;
    }

    /** The pass's verdicts: a card still waiting for one takes its poster. */
    heard(verdicts: readonly TmdbCardTitleVerdict[]): void {
        const posters: TmdbCardPosterHeard[] = [];
        for (const verdict of verdicts) {
            if (verdict.poster !== undefined)
                posters.push([verdict, verdict.poster]);
        }
        this.learn(posters);
    }

    /** « Vider le cache TMDB », or a new source: every poster asked again. */
    forget(): void {
        this.generation += 1;
        this.known.set(new Map());
        this.asked.clear();
        this.waiting = [];
    }

    private ask(): void {
        const source = this.source;
        const titles = this.waiting;
        this.waiting = [];
        if (!source) return;
        const generation = this.generation;
        for (let at = 0; at < titles.length; at += ASKED_AT_ONCE) {
            source
                .lookUp(titles.slice(at, at + ASKED_AT_ONCE), (posters) => {
                    if (generation === this.generation) this.learn(posters);
                })
                .catch((error) =>
                    console.warn('[C161] card posters unread:', error)
                );
        }
    }

    private learn(posters: readonly TmdbCardPosterHeard[]): void {
        let next: Map<string, string | null> | null = null;
        for (const [title, path] of posters) {
            const key = keyOf(title.type, title.title);
            // Forgotten meanwhile, or never asked by a card: not kept.
            if (!this.asked.has(key)) continue;
            next ??= new Map(this.known());
            next.set(key, path);
        }
        if (next) this.known.set(next);
    }
}
