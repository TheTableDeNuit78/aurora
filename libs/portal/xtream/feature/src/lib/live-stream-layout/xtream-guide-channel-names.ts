import {
    liveChannelShownName,
    liveTwinKey,
    type LiveTwinRow,
} from '@iptvnator/portal/xtream/data-access';
import {
    applyChannelNameStrip,
    stripCountryPrefix,
} from '@iptvnator/shared/m3u-utils';

/** A guide row: its name, and the stream it plays. */
type GuideNameRow = LiveTwinRow & { readonly xtream_id: number };

const NO_STREAMS: ReadonlySet<number> = new Set();

/**
 * The guide's name for a row of `rows` — idea 7, C104 A: without its frames,
 * as its tile —, its country prefix stripped while `strip` is on, except
 * where it tells two channels apart ({@link guideStreamsKeepingPrefix}).
 */
export function guideChannelNamer(
    rows: readonly GuideNameRow[],
    strip: boolean | null | undefined
): (row: GuideNameRow) => string {
    const kept = strip ? guideStreamsKeepingPrefix(rows) : NO_STREAMS;
    return (row) =>
        applyChannelNameStrip(
            liveChannelShownName(row),
            strip && !kept.has(row.xtream_id)
        );
}

/**
 * The streams whose guide name keeps its country prefix while « strip country
 * prefix » is on: those the strip would give the same name as another channel
 * of the account. Seen by the first window on 23 Nov 2026 at 19:09, on Hugo's
 * profile (the setting on): « Toutes les chaînes » showed 16 names twice —
 * « FR - TF1 HD » and « BE - TF1 HD » both read « TF1 HD », « FR - EUROSPORT 1
 * UHD » and the Flemish « BE - EUROSPORT 1 UHD » both « EUROSPORT 1 UHD »,
 * each with its own schedule. A tile keeps its tag whatever the setting
 * (`grid-channel-tile.ts`); a guide row has only its name, so the prefix stays
 * where it tells two channels apart. A channel's twins (one channel sent twice
 * under one name, idea 3) are one channel, and lose it. Read on all the rows
 * the guide is given — not on the whole account: a hidden German or English
 * copy would keep the prefix of 240 rows with no double in sight (measured by
 * the first window) —, so a stream reads the same in each group and in the
 * search.
 */
export function guideStreamsKeepingPrefix(
    rows: readonly GuideNameRow[]
): ReadonlySet<number> {
    // The stripped name → its first row; once a second comes, the channel
    // (the whole name) both are, or null when two channels read the same. The
    // whole name is only read then: 2.2 ms instead of 2.9 on Hugo's 2 260
    // rows (23 Nov 2026, three passes).
    const byName = new Map<string, GuideNameRow | string | null>();
    const names = rows.map((row) => {
        const shown = liveChannelShownName(row);
        const name = liveTwinKey(stripCountryPrefix(shown));
        const seen = name ? byName.get(name) : null;
        if (seen === undefined) byName.set(name, row);
        else if (seen !== null) {
            const channel = liveTwinKey(shown);
            const first =
                typeof seen === 'string'
                    ? seen
                    : liveTwinKey(liveChannelShownName(seen));
            byName.set(name, first === channel ? channel : null);
        }
        return name;
    });
    const kept = new Set<number>();
    rows.forEach((row, index) => {
        if (names[index] && byName.get(names[index]) === null)
            kept.add(row.xtream_id);
    });
    return kept;
}
