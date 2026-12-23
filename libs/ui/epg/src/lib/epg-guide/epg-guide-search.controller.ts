import { computed, signal } from '@angular/core';
import { EpgGuideSearchHit, EpgGuideSearchUpdate } from './epg-guide-source';

/** No letter for this long: the typing pauses. */
const SEARCH_PAUSE_MS = 300;
const SEARCH_MAX_RESULTS = 20;
/** Shortest query that runs a search — and shows the results panel. */
export const EPG_GUIDE_SEARCH_MIN_LENGTH = 2;

/**
 * The programme search. The source is asked at each letter: what this PC knows
 * answers without waiting, and `typed` tells it when the typing pauses, for
 * what it asks of a provider (5-GUIDE-RECHERCHE-CHAQUE-LETTRE-F1: each letter
 * emptied the list, then waited 300 ms before asking anyone). The last answer
 * stays on screen until the next one, or until that pause.
 * Abandon the old request when the term changes.
 */
export class EpgGuideSearchController {
    readonly query = signal('');
    readonly results = signal<EpgGuideSearchHit[]>([]);
    readonly progress = signal<{ checked: number; total: number } | null>(null);
    readonly status = signal<'idle' | 'loading' | 'error'>('idle');
    readonly enabled: boolean;
    /** True while the query is long enough for the results panel to show. */
    readonly panelVisible = computed(
        () =>
            this.enabled &&
            this.query().trim().length >= EPG_GUIDE_SEARCH_MIN_LENGTH
    );

    private timer?: number;
    private request?: AbortController;

    constructor(
        private readonly search?: (
            query: string,
            signal: AbortSignal,
            report: (update: EpgGuideSearchUpdate) => void,
            typed: Promise<void>
        ) => Promise<EpgGuideSearchHit[]>
    ) {
        this.enabled = typeof search === 'function';
    }

    setQuery(query: string): void {
        // A space more, before or after: the same word, asked already.
        if (query !== this.query() && query.trim() === this.query().trim()) {
            this.query.set(query);
            return;
        }
        // The same words asked again (another scope, a guide refreshed): the
        // hits on screen are of what was there before.
        const isTyping = query !== this.query();
        this.query.set(query);
        this.destroy();
        this.progress.set(null);
        const term = query.trim();
        const search = this.search;
        const isAsked = term.length >= EPG_GUIDE_SEARCH_MIN_LENGTH && !!search;
        if (!isTyping || !isAsked) this.results.set([]);
        if (!isAsked) {
            this.status.set('idle');
            return;
        }
        const request = new AbortController();
        this.request = request;
        // Said above the lines: at each letter, it would push them down and up.
        this.status.update((said) =>
            said === 'idle' && this.results().length > 0 ? said : 'loading'
        );
        let isAnswered = false;
        const show = (hits: readonly EpgGuideSearchHit[]) => {
            isAnswered = true;
            this.results.set(hits.slice(0, SEARCH_MAX_RESULTS));
        };
        const typed = new Promise<void>((resolve) => {
            this.timer = window.setTimeout(() => {
                if (!isAnswered) this.results.set([]);
                this.status.set('loading');
                resolve();
            }, SEARCH_PAUSE_MS);
        });
        const ask = async () => {
            try {
                const hits = await search(
                    term,
                    request.signal,
                    ({ matches, checked, total }) => {
                        if (request.signal.aborted) return;
                        show(matches);
                        this.progress.set({ checked, total });
                    },
                    typed
                );
                if (request.signal.aborted) return;
                window.clearTimeout(this.timer);
                show(hits);
                this.progress.set(null);
                this.status.set('idle');
            } catch {
                if (request.signal.aborted) return;
                window.clearTimeout(this.timer);
                if (!isAnswered) this.results.set([]);
                this.progress.set(null);
                this.status.set('error');
            }
        };
        void ask();
    }

    destroy(): void {
        window.clearTimeout(this.timer);
        this.request?.abort();
    }
}
