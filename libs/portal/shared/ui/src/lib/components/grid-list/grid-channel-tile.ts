import {
    channelNameShown,
    channelNameWithoutQuality,
    channelTagShown,
    type TitleCountries,
    titleQualityTags,
} from '@iptvnator/shared/interfaces';
import {
    channelInitials,
    type ChannelNameSource,
    channelShownName,
    channelTagAndName,
    longProviderTag,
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

export interface GridChannelTileSource extends ChannelNameSource {
    readonly num?: unknown;
    readonly category_id?: unknown;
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
 * Adapted to IPTVnator's grid item: the tag and the name from
 * {@link channelTagAndName}, the initials from its `channelInitials`. The tag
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
    const split = channelTagAndName(item);
    const raw = channelShownName(item);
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
