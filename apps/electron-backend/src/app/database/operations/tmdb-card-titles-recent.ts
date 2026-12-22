import { sql, type SQL } from 'drizzle-orm';

/**
 * 3R-RECHERCHE-NOM-FR-FICHE-F5 (C419 B; Hugo, 8 Dec 2026 at 22:16: « le
 * defaut en lien avec crawler corrige le mtn , car il se peut que d'autre
 * films ou serie soient touche » ; 22:37 : « 419 ca serait pas mieux B A? »):
 * a film or series of this year or the last — its provider's name carries
 * « (2025) » or « (2026) » in 2026 — that TMDB matched without a name to wear
 * (TMDB had no French name yet: « FR - Crawlers (2026) » matched on 5 Dec
 * 2026, « Venimeuses » on its sheet three days later) is asked again after
 * 3 days, not 30, by its TMDB number, until it has one. In a copy of Hugo's
 * base (8 Dec 2026, `notes/fenetre-5-crawlers/mesure-requetes.cjs`): 7 551
 * film and 2 226 series names of 2025 or 2026 matched without a name, 1 695
 * and 984 of them read more than 3 days before — asked by their number, in
 * the pass's batches (120 ms between two asks), never by a search: at most
 * about 3 260 asks a day once all are older than 3 days. 623 of them already
 * have an original other than their name (`mesure-b-origine.cjs`): too few
 * to make the query read the original's line too.
 */
export const RECENT_UNNAMED_TTL_MS = 3 * 24 * 60 * 60 * 1000;

/** « (last year) » and « (this year) », as the provider writes its release tag. */
export function recentReleaseTags(now: number): readonly [string, string] {
    const year = new Date(now).getUTCFullYear();
    return [`(${year - 1})`, `(${year})`];
}

/** Whether a provider's name carries one of the two recent release tags. */
export function isRecentTitle(title: string, now: number): boolean {
    return recentReleaseTags(now).some((tag) => title.includes(tag));
}

/** `isRecentTitle` in SQL: `instr` reads the same exact letters as `includes`. */
export function recentTitleSql(title: SQL, now: number): SQL {
    const [last, current] = recentReleaseTags(now);
    return sql`(instr(${title}, ${last}) > 0 OR instr(${title}, ${current}) > 0)`;
}
