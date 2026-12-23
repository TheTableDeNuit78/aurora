import {
    channelNameShown,
    channelNameWithoutFrames,
    channelNameWithoutQuality,
    channelTagShown,
    type TitleCountries,
    titleQualityTags,
} from '@iptvnator/shared/interfaces';
import {
    channelInitials,
    splitCountryPrefix,
} from '@iptvnator/shared/m3u-utils';
import { withCategoryUltraHd } from './grid-card-labels';

/**
 * What the old Aurora's live tile wrote (`TuileChaine`,
 * `notes/ecrans-ancien/direct.md` § 2): « the country code, the channel
 * number, then the name », and the channel's initials in the logo slot when
 * it has no picture.
 */
export interface GridChannelTile {
    /**
     * Framed before the number: « FR », « AR », « 4K-DE », « Québec » for
     * « CAFR » or « QC » (D820), or null.
     */
    readonly prefix: string | null;
    /** The provider's channel number (« 522 »), when the item carries one. */
    readonly number: string | null;
    /** The name without its tag; the quality words stay (« TF1 HD »). */
    readonly name: string;
    /** Two or three letters for a channel without a logo (« GO », « DA1 »). */
    readonly initials: string;
    /**
     * « 4K » after the name (Hugo, 27 Nov 2026 at 12:45): its category says
     * 4K and its name writes no definition of its own — Films' rule.
     */
    readonly ultraHd: boolean;
    /**
     * Idea 44: « FHD », the button that opens the channel's versions, '' when
     * this one says no quality — the name then leaves its own quality to it.
     * Null for a channel with a single version: no button.
     */
    readonly version: string | null;
}

export interface GridChannelTileSource {
    readonly num?: unknown;
    readonly title?: unknown;
    readonly o_name?: unknown;
    readonly name?: unknown;
    readonly category_id?: unknown;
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
function longProviderTag(
    raw: string
): { readonly prefix: string; readonly name: string } | null {
    const match = LONG_TAG.exec(raw);
    if (!match || !LONG_PROVIDER_TAGS.has(match[1])) return null;
    const name = raw.slice(match[0].length).trim();
    return name ? { prefix: match[1], name } : null;
}

function rawName(item: GridChannelTileSource): string {
    for (const value of [item.title, item.o_name, item.name]) {
        if (typeof value === 'string') return value;
    }
    return '';
}

/**
 * The provider's name without its frames (idea 7, C104 A): « ##### SPORT
 * ##### » reads « SPORT », « FR - TF1 FHD ◉ » reads « FR - TF1 FHD ».
 */
function shownName(item: GridChannelTileSource): string {
    return channelNameWithoutFrames(rawName(item).trim());
}

function channelNumber(value: unknown): string | null {
    const number =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && /^\s*\d+\s*$/.test(value)
              ? Number(value)
              : NaN;
    return Number.isInteger(number) && number > 0 ? String(number) : null;
}

/**
 * The framed tag and the name after it: IPTVnator's own rule
 * (`splitCountryPrefix`, the one behind « strip country prefix »), the
 * bracket tag and the 4-letter codes it does not know — read on the name
 * without its frames (« ##### |CA| CANADA ##### » → « CA » and « CANADA »).
 */
export function gridChannelName(item: GridChannelTileSource): {
    readonly prefix: string | null;
    readonly name: string;
} {
    const raw = shownName(item);
    const bracket = BRACKET_TAG.exec(raw);
    return bracket && raw.slice(bracket[0].length).trim()
        ? {
              prefix: bracket[1].trim() || null,
              name: raw.slice(bracket[0].length).trim(),
          }
        : (longProviderTag(raw) ?? splitCountryPrefix(raw));
}

/**
 * Adapted to IPTVnator's grid item: the tag and the name from
 * {@link gridChannelName}, the initials from its `channelInitials`. The tag
 * stays on screen, framed, whatever « strip country prefix » says; the
 * country at the end goes where it tells no channel of the account apart
 * (`countries`, D798 — none given: the name stays whole). Quebec is written
 * out, on the tag and at the end, account or not (D820). `fallback` names a
 * nameless channel (the grid's translated « Untitled »). A channel of a
 * `categoryName` that says 4K wears « 4K », unless its name writes its own
 * definition (« … FHD », « |4K| … UHD ») — read on the names alone, no
 * stream opened (Hugo, 27 Nov 2026 at 12:52: « j'ai pas envie de voir
 * chaque flux »).
 */
export function gridChannelTile(
    item: GridChannelTileSource,
    fallback: string,
    countries: TitleCountries | null = null,
    categoryName: string | null = null,
    version: string | null = null
): GridChannelTile {
    const split = gridChannelName(item);
    const raw = shownName(item);
    const tags = categoryName ? titleQualityTags(raw) : null;
    const name = split.name
        ? channelNameShown(split.prefix, split.name, countries)
        : fallback;
    return {
        prefix: split.prefix ? channelTagShown(split.prefix) : null,
        number: channelNumber(item.num),
        name: version === null ? name : channelNameWithoutQuality(name),
        version,
        // IPTVnator's initials cut the 2-3 letter tags themselves; a 4-letter
        // code is cut here (« CAFR - LCN HD » → « LCN », not « CA »), and
        // nothing more, so « ES - A3 - Sports » still reads « A3 ».
        initials: channelInitials(longProviderTag(raw)?.name ?? raw),
        ultraHd:
            !!tags &&
            withCategoryUltraHd(tags, categoryName).length > tags.length,
    };
}
