import {
    normalizeTitleKeys,
    titleYearsCompatible,
} from './title-normalization.util';
import type { VodSourceMatchConfidence } from './vod-source.interface';

/** The film whose other copies are looked for. */
export interface WantedFilm {
    readonly exact: string;
    /** Without its trailing year. */
    readonly base: string;
    readonly year: number | null;
}

export interface FilmSourceMatch {
    readonly confidence: VodSourceMatchConfidence;
    /** The year the row's own title says. */
    readonly year: number | null;
}

/**
 * A year written in brackets — "Dune (1984)", the commonest catalog form.
 *
 * `normalizeTitleKeys` strips bracketed segments wholesale, because they
 * usually hold quality and language tags. A year written that way therefore
 * survives in neither key, and both Dunes normalize to exactly "dune" — which
 * the exact tier accepts without ever consulting the year, so failover could
 * switch the user to the other film entirely.
 */
export function bracketedYear(title: string): number | null {
    const match = title.match(/[([{]\s*(19\d{2}|20\d{2})\s*[)\]}]/);
    return match ? Number(match[1]) : null;
}

/** The year a row's title says, in either form providers write it. */
export function filmSourceYear(title: string): number | null {
    return normalizeTitleKeys(title).trailingYear ?? bracketedYear(title);
}

/** `year`: the one the caller knows, else the one on the title. */
export function wantedFilm(title: string, year?: number | null): WantedFilm {
    const { exact, base } = normalizeTitleKeys(title);
    return { exact, base, year: year ?? filmSourceYear(title) };
}

/**
 * Whether a row of another account is the film wanted: the rule of « Sources »,
 * on the PC (`title-sources.operations.ts`) and on the phone
 * (`pwa-title-sources.ts`).
 */
export function matchFilmSource(
    title: string,
    wanted: WantedFilm
): FilmSourceMatch | null {
    const keys = normalizeTitleKeys(title);
    const bracketed = bracketedYear(title);
    const year = keys.trailingYear ?? bracketed;
    // Two films share a title far too often for the year to be optional, and
    // it applies to BOTH tiers: "Dune (1984)" normalizes to exactly the same
    // string as "Dune", so an exact match says nothing about which film it
    // is. When each side states a year and they disagree, it is not the same
    // movie. An unknown year still never blocks.
    //
    // The exact tier reads only the BRACKETED year, though. Reaching it means
    // both titles are the same string, so any trailing four digits belong to
    // both — and comparing a number that is part of the NAME against a release
    // year from metadata rejects the very copy it was meant to confirm:
    // "Blade Runner 2049" against a stated 2017 vanishes the moment enrichment
    // lands. Brackets are never part of a name, so that form still decides.
    if (
        keys.exact !== '' &&
        keys.exact === wanted.exact &&
        titleYearsCompatible(bracketed, wanted.year)
    )
        return { confidence: 'exact', year };
    return keys.base === wanted.base && titleYearsCompatible(year, wanted.year)
        ? { confidence: 'fuzzy', year }
        : null;
}
