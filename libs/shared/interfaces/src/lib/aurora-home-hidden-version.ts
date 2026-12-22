/**
 * C346 a (Hugo, 4 Dec 2026 at 02:54: « Instantané + Annuler »): « Retirer »
 * of the Home page reaches the other device at once, and its « Annuler »
 * takes it back there too. A title's mark only ever grows — the server, the
 * passes and the PC's mirror keep its greatest value —, so the value carries
 * a version above the second it hides: `version × 2^32 + second`. « Annuler »
 * writes the next version with the second hidden before (0: none): greater,
 * it wins everywhere. A mark of before is version 0: its value, its second.
 * Seconds stay below 2^32 until 2106; versions below 2^21 (safe integers).
 */
export const AURORA_HOME_HIDDEN_VERSION_STEP = 2 ** 32;

/** The second of the last view a mark's value hides (0: none). */
export const auroraHomeHiddenSecondOf = (value: number): number =>
    value % AURORA_HOME_HIDDEN_VERSION_STEP;

/** The version of a mark's value: 0 for a mark of before. */
export const auroraHomeHiddenVersionOf = (value: number): number =>
    Math.floor(value / AURORA_HOME_HIDDEN_VERSION_STEP);

/** The value that hides the views up to `second`, at `version`. */
export const auroraHomeHiddenValue = (
    version: number,
    second: number
): number => version * AURORA_HOME_HIDDEN_VERSION_STEP + second;

/**
 * What hides the views up to `second` over `held`, the title's value
 * (undefined: none) — at its version, so greater —; null when `held`
 * hides them already.
 */
export function auroraHomeHiddenRaised(
    held: number | undefined,
    second: number
): number | null {
    if (held === undefined) return second;
    if (auroraHomeHiddenSecondOf(held) >= second) return null;
    return auroraHomeHiddenValue(auroraHomeHiddenVersionOf(held), second);
}

/**
 * What « Annuler » writes over `wrote`, the value its « Retirer » wrote:
 * the next version, hiding again only what `before` hid (0: nothing).
 */
export const auroraHomeHiddenRevoked = (
    wrote: number,
    before: number
): number =>
    auroraHomeHiddenValue(
        auroraHomeHiddenVersionOf(wrote) + 1,
        auroraHomeHiddenSecondOf(before)
    );
