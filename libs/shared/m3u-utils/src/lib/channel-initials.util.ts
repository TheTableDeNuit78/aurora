import { stripCountryPrefix } from './strip-country-prefix.util';

/**
 * Quality and feed tags: they never tell one channel from another, so they
 * never make its initials ("TF1 HEVC" is TF1, "DAZN 1 FHD" is DA1).
 */
const TECHNICAL_WORDS = new Set([
    'HEVC',
    'H265',
    'H264',
    'FHD',
    'UHD',
    'HD',
    'SD',
    '4K',
    '8K',
    'VIP',
    'PPV',
    'RAW',
    'BACKUP',
    'LIVE',
]);

/** "[FR] TF1": the bracket tag the shared prefix strip does not know. */
const BRACKET_TAG = /^\s*\[[^\]]{1,10}\]\s*/u;

/**
 * The two or three letters shown in a channel's logo slot when it has no
 * picture — Aurora's live cards ("Direct — A. Cartes vivantes", the old app's
 * `sigleChaine`, adapted here): a TV icon repeated a hundred times tells no
 * channel apart, and most provider channels have no logo.
 *
 * On the name without its country tag (the shared `stripCountryPrefix`) and
 * without quality words:
 *   1. a short first word (3 characters at most) stays whole — TF1, M6, C8;
 *   2. a one- or two-digit second word joins the first two letters — DAZN 1
 *      → DA1, FRANCE 2 → FR2, DAZN 10 → DA10 (never cut: 10, 11 and 12 would
 *      all read DA1);
 *   3. otherwise the first two letters — EUROSPORT → EU, CANAL+ SPORT → CA.
 * Two letters, not one: DAZN 1 and DISNEY+ 1 would both read D1.
 * A name with no letter or digit gives "TV": an empty slot is worse than a
 * generic one.
 */
export function channelInitials(name: string | null | undefined): string {
    const words = stripCountryPrefix((name ?? '').replace(BRACKET_TAG, ''))
        .toLocaleUpperCase('fr')
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word && !TECHNICAL_WORDS.has(word));
    const [first, second = ''] = words;
    if (!first) return 'TV';
    if (first.length <= 3) return first;
    if (/^\d{1,2}$/.test(second)) return first.slice(0, 2) + second;
    return first.slice(0, 2);
}
