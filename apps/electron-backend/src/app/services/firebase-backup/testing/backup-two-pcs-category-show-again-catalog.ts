/**
 * 3R-CATEGORIES-FR-CACHEES, part B: the provider's catalog of
 * `backup-two-pcs-category-show-again.sqlite.spec.ts` and of its steps
 * (`backup-two-pcs-category-show-again-scenarios.ts`) — Hugo's 45
 * categories (16 French film ones, 21 French series ones and 8 others), and
 * one witness category per essay where a PC listens. No side effect: the
 * spec reads it too (the steps' file runs its step on import).
 */

/** A's account, brought to B by the backup (the same id on both). */
export const ACCOUNT = 'show-again-account';
/** B's own account of the same provider, added on B before the backup: the twin. */
export const OWN_ACCOUNT = 'show-again-own-account';
/** A's account deleted, then added again: a new id. */
export const READDED_ACCOUNT = 'show-again-readded-account';
export const PROVIDER = {
    name: 'Hugo TV',
    serverUrl: 'http://provider.test:8080',
    username: 'hugo-user',
    password: 'pw-secret',
    type: 'xtream' as const,
};

/** Written by a listening step once open (the spec then makes the other PC act). */
export const LISTEN_READY = '@@two-pcs-ready@@';
/** Written by a listening step the first time it holds the 45 hidden. */
export const SAW_ALL_HIDDEN = '@@two-pcs-saw-all-hidden@@';

export interface CatalogCategory {
    readonly id: number;
    readonly name: string;
    readonly type: 'movies' | 'series';
}

const range = (count: number): number[] =>
    Array.from({ length: count }, (_, index) => index + 1);

export const MOVIE_CATEGORIES: readonly CatalogCategory[] = range(16)
    .map((n) => ({
        id: 100 + n,
        name: `VOD - Film ${n} [FR]`,
        type: 'movies' as const,
    }))
    .concat(
        range(4).map((n) => ({
            id: 120 + n,
            name: `VOD - Movie ${n} [EN]`,
            type: 'movies' as const,
        }))
    );

export const SERIES_CATEGORIES: readonly CatalogCategory[] = range(21)
    .map((n) => ({
        id: 200 + n,
        name: `SRS - Série ${n} [FR]`,
        type: 'series' as const,
    }))
    .concat(
        range(4).map((n) => ({
            id: 230 + n,
            name: `SRS - Show ${n} [EN]`,
            type: 'series' as const,
        }))
    );

/** One per listening essay: sent after its 45, it says they all came. */
export const WITNESS_CATEGORIES: readonly CatalogCategory[] = range(5).map(
    (n) => ({ id: 300 + n, name: `Témoin ${n}`, type: 'movies' as const })
);

export const witness = (n: number): string => `Témoin ${n}`;

/** Hugo's 45 categories, by name (the witnesses apart). */
export const ALL: readonly string[] = MOVIE_CATEGORIES.concat(
    SERIES_CATEGORIES
).map((one) => one.name);

/** The 37 French ones: what « Français seul » lists. */
export const FRENCH: readonly string[] = ALL.filter(
    (name) => name.indexOf('[FR]') >= 0
);
