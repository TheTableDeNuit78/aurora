import {
    readProviderText,
    sanitizeProviderOverview,
} from '@iptvnator/shared/interfaces';

/** A provider's text that says something: no stand-in, no bare address. */
function providerProse(value: unknown): string | null {
    return sanitizeProviderOverview(readProviderText(value));
}

/**
 * DEFAUT-RESUME-LANGUE: the overview a sheet shows. TMDB's goes first, except
 * when it has none in the app's language and gives the title's own instead
 * (`aurora_original_overview`): the provider's text then goes first, `own` or
 * else `other`, the field beside it. Without one, TMDB's still beats nothing.
 */
export function shownOverview(
    tmdb: { overview?: string; aurora_original_overview?: true },
    own: string,
    other?: string
): string {
    const theirs = tmdb.aurora_original_overview
        ? (providerProse(own) ?? providerProse(other))
        : null;
    return theirs ?? (tmdb.overview?.trim() ? tmdb.overview : own);
}
