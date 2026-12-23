import {
    channelNameWithoutFrames,
    channelsToldApartByCountry,
} from '@iptvnator/shared/interfaces';
import { splitCountryPrefix } from './strip-country-prefix.util';

/** What a channel's name is read from, whatever its list. */
export interface ChannelNameSource {
    readonly title?: unknown;
    readonly o_name?: unknown;
    readonly name?: unknown;
}

/** "[FR] TF1": the bracket tag the shared prefix rule does not know. */
const BRACKET_TAG = /^\s*\[([^\]]{1,10})\]\s*/u;

/**
 * The 4-letter codes providers write before « - » (#18, 22 Nov 2026).
 * IPTVnator's rule takes any bare 2-3 letter word for a tag, but a 4-letter
 * one for a title's first word (« DUNE - Part Two »), so 221 of Hugo's
 * channels kept their code in their name: « CAFR - » 145 (French Canada,
 * written « Québec », D820), « GOBX - » 31, « KIDS - » 31, « ETHO - » 14
 * (`notes/fenetre-4-travail/cadres/prefixes-longs.cjs`, none on a film or
 * a series). The list is closed, as the old Aurora's was
 * (`src/shared/text.ts:147-163`, whose 4-letter codes these are): any other
 * word keeps its title. The separators are IPTVnator's dashes; « | » it
 * already cuts.
 */
const LONG_PROVIDER_TAGS: ReadonlySet<string> = new Set([
    'CAFR',
    'ETHO',
    'GOBX',
    'KIDS',
    'LIVE',
    'NEXT',
    'UEFA',
]);
const LONG_TAG = /^([A-Z]{4})(?: - |- | -)/u;

/** « CAFR - LCN HD » → « CAFR » and « LCN HD »; null for anything else. */
export function longProviderTag(
    raw: string
): { readonly prefix: string; readonly name: string } | null {
    const match = LONG_TAG.exec(raw);
    if (!match || !LONG_PROVIDER_TAGS.has(match[1])) return null;
    const name = raw.slice(match[0].length).trim();
    return name ? { prefix: match[1], name } : null;
}

function rawName(item: ChannelNameSource): string {
    for (const value of [item.title, item.o_name, item.name]) {
        if (typeof value === 'string') return value;
    }
    return '';
}

/**
 * The provider's name without its frames (idea 7, C104 A): « ##### SPORT
 * ##### » reads « SPORT », « FR - TF1 FHD ◉ » reads « FR - TF1 FHD ».
 */
export function channelShownName(item: ChannelNameSource): string {
    return channelNameWithoutFrames(rawName(item).trim());
}

/**
 * The framed tag and the name after it: IPTVnator's own rule
 * (`splitCountryPrefix`, the one behind « strip country prefix »), the
 * bracket tag and the 4-letter codes it does not know — read on the name
 * without its frames (« ##### |CA| CANADA ##### » → « CA » and « CANADA »).
 */
export function channelTagAndName(item: ChannelNameSource): {
    readonly prefix: string | null;
    readonly name: string;
} {
    const raw = channelShownName(item);
    const bracket = BRACKET_TAG.exec(raw);
    return bracket && raw.slice(bracket[0].length).trim()
        ? {
              prefix: bracket[1].trim() || null,
              name: raw.slice(bracket[0].length).trim(),
          }
        : (longProviderTag(raw) ?? splitCountryPrefix(raw));
}

/** One answer per list: a store keeps its list until it changes. */
const APART = new WeakMap<object, ReadonlySet<string>>();

/**
 * {@link channelsToldApartByCountry} over an account's channels, worked out
 * once per list (5-DIRECT-F5): reading 21 735 names took 5 ms before
 * Direct's first picture, again at each of its openings. Xtream's store asks
 * for it in an idle moment, before Direct is opened.
 */
export function accountCountriesApart(
    channels: readonly object[]
): ReadonlySet<string> {
    let apart = APART.get(channels);
    if (!apart) {
        apart = channelsToldApartByCountry(
            (function* () {
                for (const item of channels) {
                    yield channelTagAndName(item as ChannelNameSource);
                }
            })()
        );
        APART.set(channels, apart);
    }
    return apart;
}
