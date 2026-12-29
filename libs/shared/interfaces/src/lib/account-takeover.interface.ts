/**
 * Idea 159 (Hugo, 22 Dec 2026): a new subscription goes on with what he had
 * on another account — favourites, history, where he stopped —, each title
 * found again in the new catalog by its name.
 */
export type AccountTakeoverType = 'live' | 'movie' | 'series';

/** One of his titles, as the account he leaves names it. */
export interface AccountTakeoverTitle {
    readonly type: AccountTakeoverType;
    readonly xtreamId: number;
    readonly title: string;
    readonly posterUrl: string | null;
}

/** A title of the new account that may be his. */
export interface AccountTakeoverCandidate {
    readonly xtreamId: number;
    readonly title: string;
    readonly posterUrl: string | null;
    /** What tells two titles of the same name apart. */
    readonly category: string;
}

export interface AccountTakeoverDoubt extends AccountTakeoverTitle {
    /** The likeliest first. */
    readonly candidates: readonly AccountTakeoverCandidate[];
}

export interface AccountTakeoverPreview {
    /** One title only can be it: taken without asking. */
    readonly found: readonly AccountTakeoverTitle[];
    /** He chooses. */
    readonly doubtful: readonly AccountTakeoverDoubt[];
    /** Not in the new catalog. */
    readonly missing: readonly AccountTakeoverTitle[];
}

/** His answer for one doubtful title; one he leaves out stays behind. */
export interface AccountTakeoverChoice {
    readonly type: AccountTakeoverType;
    readonly from: number;
    readonly to: number;
}
