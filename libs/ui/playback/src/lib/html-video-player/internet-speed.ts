/**
 * Idea 198: how fast this device's internet is, right now, in megabits per
 * second — read from a large picture of TMDB, a site the app already asks for
 * its posters. Nothing more is asked of the provider: a second connection
 * there could cut the film.
 */

/**
 * Two backdrops of 1.7 MB, open to any page (`Access-Control-Allow-Origin:
 * *`), measured on 23 Dec 2026: 0.12 s after their first byte at Hugo's.
 */
export const SPEED_PICTURES = [
    'https://image.tmdb.org/t/p/original/9n2tJBplPbgR2ca05hS5CKXwP2c.jpg',
    'https://image.tmdb.org/t/p/original/8YFL5QQVPy3AgrEQxNYVSgiPEbe.jpg',
] as const;

/** Read no longer than this: a slow line owes its bytes to the film. */
export const SPEED_READ_MS = 3_000;

/** No first byte by then: nothing is known, so nothing is said. */
export const SPEED_ANSWER_MS = 5_000;

/** A picture that ends before this many bytes is too small to tell. */
export const SPEED_ENOUGH_BYTES = 500_000;

/** One picture's speed, or null: no answer, refused, or too small. */
async function pictureSpeed(url: string): Promise<number | null> {
    const abort = new AbortController();
    let timer = setTimeout(() => abort.abort(), SPEED_ANSWER_MS);
    let bytes = 0;
    let first: number | null = null;
    let last = 0;
    let cut = false;
    try {
        const response = await fetch(url, {
            cache: 'no-store',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            signal: abort.signal,
        });
        const reader = response.ok ? response.body?.getReader() : undefined;
        if (!reader) return null;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            last = performance.now();
            // The clock starts with the first bytes: the wait before them is
            // the distance to the site, not the line's speed.
            if (first === null) {
                first = last;
                clearTimeout(timer);
                timer = setTimeout(() => {
                    cut = true;
                    abort.abort();
                }, SPEED_READ_MS);
            } else {
                bytes += value.byteLength;
            }
        }
    } catch {
        // Cut on time, what came tells the speed; else there was no answer.
        if (!cut) return null;
        last = performance.now();
    } finally {
        clearTimeout(timer);
    }
    if (first === null || (!cut && bytes < SPEED_ENOUGH_BYTES)) return null;
    return (bytes * 8) / 1_000 / Math.max(1, last - first);
}

/**
 * The line's speed. A first picture that reaches `enough` proves it; below,
 * the second one is asked too and the best of the two is kept: a slow moment
 * of the site alone never passes for a slow line. Null when either is
 * missing.
 */
export async function measureInternetSpeed(
    enough: number
): Promise<number | null> {
    let best = 0;
    for (const url of SPEED_PICTURES) {
        const speed = await pictureSpeed(url);
        if (speed === null) return null;
        best = Math.max(best, speed);
        if (best >= enough) break;
    }
    return best;
}
