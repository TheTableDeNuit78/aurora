type PlaylistId = string | null | undefined;

/** Keep synchronous request ownership independent of cold detail resolution. */
export function createXtreamDetailsRequestGuard(
    getCurrentPlaylistId: () => PlaylistId
) {
    let generation = 0;

    return {
        begin(expectedPlaylistId: string): () => boolean {
            const requestGeneration = ++generation;
            return () =>
                requestGeneration === generation &&
                getCurrentPlaylistId() === expectedPlaylistId;
        },
        invalidate(): void {
            generation += 1;
        },
    };
}

/**
 * The provider's detail answers, kept for the session (C141 a, Hugo,
 * 25 Nov 2026): a sheet opened again draws at once from its last answer,
 * then asks the provider in silence and changes only if the answer did.
 *
 * Each answer is kept as its JSON text, so nothing done later to the
 * selection (TMDB merges, playback recovery) can leak into it, and the
 * silent refresh compares two strings. The least recently opened answers go
 * first, past `maxEntries` or `maxChars` (UTF-16 units, about twice as many
 * bytes).
 */
export function createXtreamDetailsAnswerCache(
    maxEntries = 40,
    maxChars = 8_000_000
) {
    const answers = new Map<string, string>();
    let chars = 0;
    const drop = (key: string): void => {
        const answer = answers.get(key);
        if (answer === undefined) return;
        chars -= answer.length;
        answers.delete(key);
    };

    return {
        /** The kept answer's JSON text, now the most recently opened. */
        get(key: string): string | undefined {
            const answer = answers.get(key);
            if (answer === undefined) return undefined;
            answers.delete(key);
            answers.set(key, answer);
            return answer;
        },
        /** The kept answer's JSON text, its place left as it is. */
        peek(key: string): string | undefined {
            return answers.get(key);
        },
        /** The kept keys, the least recently opened first. */
        keys(): string[] {
            return [...answers.keys()];
        },
        set(key: string, answer: string): void {
            drop(key);
            if (answer.length > maxChars) return;
            answers.set(key, answer);
            chars += answer.length;
            for (const oldest of answers.keys()) {
                if (answers.size <= maxEntries && chars <= maxChars) break;
                drop(oldest);
            }
        },
        delete: drop,
    };
}

/**
 * C145 d1: does a series' fresher answer list other seasons or episodes —
 * one out since, a fixed stream — than the kept one on screen?
 */
export function xtreamSerieEpisodesDiffer(
    shown: { readonly episodes?: unknown; readonly seasons?: unknown },
    newer: { readonly episodes?: unknown; readonly seasons?: unknown }
): boolean {
    return (
        JSON.stringify(shown?.episodes ?? null) !==
            JSON.stringify(newer?.episodes ?? null) ||
        JSON.stringify(shown?.seasons ?? null) !==
            JSON.stringify(newer?.seasons ?? null)
    );
}

/** One kept answer per kind, playlist and provider id. */
export function xtreamDetailsAnswerKey(
    kind: 'series' | 'vod',
    playlistId: string,
    id: string | number
): string {
    return `${kind}:${playlistId}:${id}`;
}

export type XtreamDetailsAnswerCache = ReturnType<
    typeof createXtreamDetailsAnswerCache
>;

/** Why a sheet's provider answer did not come. */
export interface XtreamDetailsFailure {
    readonly error: unknown;
}

/** C145 d1: the answers, with the sheets kept on disk maybe still read back. */
export interface XtreamDetailsAnswers extends XtreamDetailsAnswerCache {
    /**
     * While the sheet's kept answers are read back, or the sheet asked ahead:
     * what its opening waits for. It carries the failure of a sheet asked
     * ahead that failed slowly — the opening's own, not asked again
     * (3R-FICHE-FOURNISSEUR-FIGE-60-S-F5).
     */
    readonly ready?: (
        key: string
    ) => Promise<XtreamDetailsFailure | undefined> | undefined;
    /**
     * C145 d2: the kept answer was asked of the provider moments ago (its
     * card's sheet asked ahead) — drawn, it is not asked again in silence.
     */
    readonly fresh?: (key: string) => boolean;
}

/** One sheet's detail request, as `requestXtreamDetails` runs it. */
export interface XtreamDetailsRequest<T> {
    readonly key: string;
    readonly isCurrent: () => boolean;
    readonly request: () => Promise<T>;
    /**
     * Draws an answer in the same task; null while it cannot (the film's
     * detail chunk is not loaded yet), and then no kept answer is used.
     */
    readonly drawNow: ((answer: T) => void) | null;
    /** Readies the drawing of a fresh answer (the film's detail chunk). */
    readonly prepare?: () => Promise<(answer: T) => void>;
    readonly setLoading: (loading: boolean) => void;
    readonly clear: () => void;
    readonly fail: (error: unknown) => void;
    /**
     * Says the failure of a sheet asked ahead, asked quietly, once its opening
     * takes it as its own — a request of the opening's own says it itself
     * (DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3).
     */
    readonly sayAhead?: (error: unknown) => void;
    readonly warn: (message: string, error: unknown) => void;
    /**
     * C139 a, « Réessayer »: the sheet is on screen already — ask again
     * without drawing the kept answer, clearing or showing the wait; a
     * failure leaves a sheet on screen as it is, and a sheet that had failed
     * (nothing kept) fails again with its new cause (3R-FICHE-HORS-LIGNE-F5).
     */
    readonly refresh?: boolean;
    /**
     * C145 d1 (Hugo, 25 Nov 2026 at 21:00): a fresher answer than the kept
     * one on screen is kept for the next opening, and nothing moves under
     * the eyes — only what must not wait is applied now (a film's playback
     * source, a series' new episodes). Without it, the fresher answer is
     * drawn.
     */
    readonly applyNewer?: (shown: T, newer: T) => void;
}

/**
 * Draws the kept answer at once when there is one, else clears the sheet and
 * shows the wait; then asks the provider. A fresh answer equal to the one on
 * screen leaves the sheet alone; a different one is kept, and drawn — or,
 * with `applyNewer` and a kept answer on screen, left for the next opening
 * (C145 d1). A failed silent refresh keeps the sheet (the next visit asks
 * again); with nothing on screen the failure is the sheet's error, as
 * before. Settles once the provider's answer is handled, never rejects.
 * While the sheets kept on disk are read back (C145 d1), it shows the wait
 * and then runs as above: a sheet among them is drawn whole, at once. A sheet
 * asked ahead that failed slowly while the opening waited for it is that
 * opening's failure: a provider that let 30 s go by is not asked for 30 more
 * before the sheet says why (3R-FICHE-FOURNISSEUR-FIGE-60-S-F5).
 */
export function requestXtreamDetails<T>(
    cache: XtreamDetailsAnswers,
    options: XtreamDetailsRequest<T>
): Promise<void> {
    const waiting = options.refresh ? undefined : cache.ready?.(options.key);
    if (!waiting) return askXtreamDetails(cache, options);
    options.setLoading(true);
    options.clear();
    return waiting
        .catch(() => undefined)
        .then((failedAhead) =>
            options.isCurrent()
                ? askXtreamDetails(cache, options, failedAhead)
                : undefined
        );
}

function askXtreamDetails<T>(
    cache: XtreamDetailsAnswers,
    options: XtreamDetailsRequest<T>,
    failedAhead?: XtreamDetailsFailure
): Promise<void> {
    const { key, isCurrent, drawNow, refresh = false } = options;
    const kept = drawNow || refresh ? cache.get(key) : undefined;
    let shown: string | undefined;
    if (refresh) {
        shown = kept;
    } else if (kept !== undefined && drawNow) {
        try {
            drawNow(JSON.parse(kept) as T);
            shown = kept;
        } catch (error) {
            cache.delete(key);
            options.warn('Kept details unusable', error);
        }
    }
    const onScreen = refresh || shown !== undefined;
    options.setLoading(!onScreen);
    if (!onScreen) options.clear();
    if (!refresh && shown !== undefined && cache.fresh?.(key))
        return Promise.resolve();

    if (failedAhead) options.sayAhead?.(failedAhead.error);
    const asked = failedAhead
        ? Promise.reject<T>(failedAhead.error)
        : options.request();
    return asked
        .then(async (answer) => {
            if (!isCurrent()) return;
            const text = JSON.stringify(answer);
            if (text !== undefined && text === shown) return;
            if (!refresh && shown !== undefined && options.applyNewer) {
                const keptOnScreen = shown;
                if (text !== undefined) cache.set(key, text);
                try {
                    options.applyNewer(JSON.parse(keptOnScreen) as T, answer);
                } catch (error) {
                    options.warn('Fresher details not applied', error);
                }
                return;
            }
            const draw = options.prepare ? await options.prepare() : drawNow;
            // Cancellation, a newer detail or another playlist can take
            // ownership while the film's detail chunk is loading.
            if (!draw || !isCurrent()) return;
            draw(answer);
            shown = text;
            if (text !== undefined) cache.set(key, text);
        })
        .catch((error: unknown) => {
            if (!isCurrent()) return;
            // A sheet on screen keeps itself (C139 a: its answer is kept). A
            // retry of a sheet that failed — nothing kept, nothing shown — is
            // a failure again, with its new cause (3R-FICHE-HORS-LIGNE-F5:
            // offline, then the PC silent… the line follows).
            if (shown !== undefined) {
                options.warn('Details refresh failed', error);
            } else {
                options.fail(error);
            }
        })
        .finally(() => {
            if (isCurrent()) options.setLoading(false);
        });
}
