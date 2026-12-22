/**
 * 3R-TEL-CATEGORIES-GERER-F5 — hide and show any category from the phone, as
 * on the PC (Hugo, 8 Dec 2026, TESTS.md: « je ne peux pas coche ce que je
 * veux dans les categories comme sur le pc […] j'aimerais comme avoir sur pc
 * cache nimporte quelle cate dans direct pareil pour film et serie » ; « je
 * vois les categoris mais […] impossible de cache ou montre une ou des
 * categoris » ; 19:17, choice B: one list, the PC's). The phone's page has no
 * database: it writes its change to the PC's server; the server tells the PC
 * (`changed`); the PC writes it exactly as its own « Gérer les catégories »
 * does, puts the account's new catalog, then answers; the phone reads the
 * answer, then the catalog. The PC's other screens and its other PC (Firebase)
 * follow as after a change made on the PC. The server keeps all of it in
 * memory only, a while, as the TV's requests (C249 b, `aurora-tv.ts`).
 */

/** The phone's requests (POST), and the PC's read of the waiting ones. */
export const AURORA_CATEGORY_REQUESTS_PATH = '/v1/aurora/categories/requests';
/** A request the PC does not take within this time is dropped (it is away). */
export const AURORA_CATEGORY_PENDING_TTL_MS = 10_000;
/** A taken request's answer is kept this long for the phone to read it. */
export const AURORA_CATEGORY_ANSWER_TTL_MS = 120_000;
/**
 * The phone waits this long for the PC's answer: its base written, then the
 * account's catalog of the type put again (a few seconds for a big one).
 */
export const AURORA_CATEGORY_ANSWER_WAIT_MS = 60_000;
/** At most this many requests kept at once (a family's phones). */
export const AURORA_CATEGORY_MAX_REQUESTS = 32;
/** At most this many category ids in one list of a request. */
export const AURORA_CATEGORY_MAX_IDS = 20_000;

/** The type of the categories, as the PC's base names it. */
export type AuroraCategoryType = 'live' | 'movies' | 'series';

/** What the phone asks the PC. Every id is the provider's (`xtream_id`). */
export interface AuroraCategoryRequest {
    id: string;
    /** The server's id of the account: the phone's playlist id. */
    account: string;
    type: AuroraCategoryType;
    /** Hidden by hand, as the PC's dialog hides them. */
    hide: number[];
    /** Shown again by hand. */
    show: number[];
    /**
     * With « French only » ticked on the phone: this type's categories of
     * another language shown by hand (C40 B), the whole list. Absent: the
     * PC's list stays as it is.
     */
    shownByHand?: number[];
}

/** What the phone reads about its request. */
export interface AuroraCategoryAnswer {
    state: 'pending' | 'taken' | 'done';
    /** Done: whether the PC wrote it. */
    ok?: boolean;
}

const ID = /^[\w-]{1,64}$/;
const TYPES: readonly unknown[] = ['live', 'movies', 'series'];

export function isAuroraCategoryRequestId(value: unknown): value is string {
    return typeof value === 'string' && ID.test(value);
}

const isCategoryType = (value: unknown): value is AuroraCategoryType =>
    TYPES.includes(value);

/** Integers only: `Number.isInteger` refuses whatever is not a number. */
function isIdList(value: unknown): value is number[] {
    return (
        Array.isArray(value) &&
        value.length <= AURORA_CATEGORY_MAX_IDS &&
        value.every((id) => Number.isInteger(id))
    );
}

/** A request as sent by a phone, or null when it is not one. */
export function parseAuroraCategoryRequest(
    value: unknown
): AuroraCategoryRequest | null {
    const body = value as Partial<AuroraCategoryRequest> | null | undefined;
    // Not an object (a string, a number): it has no valid id.
    if (!body || !isAuroraCategoryRequestId(body.id)) return null;
    if (
        typeof body.account !== 'string' ||
        !body.account ||
        body.account.length > 256
    )
        return null;
    if (!isCategoryType(body.type)) return null;
    if (!isIdList(body.hide) || !isIdList(body.show)) return null;
    if (body.shownByHand !== undefined && !isIdList(body.shownByHand))
        return null;
    return {
        id: body.id,
        account: body.account,
        type: body.type,
        hide: body.hide,
        show: body.show,
        ...(body.shownByHand !== undefined
            ? { shownByHand: body.shownByHand }
            : {}),
    };
}
