/**
 * The tags of a bouquet on a film or a series that name no language Unicode
 * knows, and that the old Aurora set apart all the same: its closed list
 * (`PREFIXES_LANGUE`, src/shared/text.ts:146-168) less the codes the rule
 * already reads. NF (Netflix), TOP, SPT (sport), EX (ex-Yugoslavia), STH
 * (South India), KD (Kannada), PB (Punjabi), EM. A label on the poster only:
 * for "Show French content only" they still say nothing.
 */
const BOUQUET_TAGS = new Set([
    'EM',
    'EX',
    'KD',
    'NF',
    'PB',
    'SPT',
    'STH',
    'TOP',
]);

/**
 * How the old rule closed a bouquet's head: "NF - ", "PB | ", "|NF|", "[NF]".
 * "TOP: Synthetic" or "TOP -Synthetic" is a title's own first word.
 */
const BOUQUET_HEAD_END = /(?:-\s+|[|\]]\s*)$/;

/** The bouquet a head names ("NF - X" → "NF"), when it names no language. */
export function bouquetTag(
    title: string,
    head: { tags: string[]; length: number } | null
): string | null {
    const tag = head?.tags.find((part) => BOUQUET_TAGS.has(part));
    return tag && BOUQUET_HEAD_END.test(title.slice(0, head?.length))
        ? tag
        : null;
}
