import { duplicateTitleKey } from './duplicate-title-key.util';

/**
 * Idea 126 (Hugo, 22 Dec 2026): a title the provider takes out and puts back
 * under another number is found again by itself — his favourite, where he
 * stopped and his history follow it — instead of « Absent du catalogue
 * actuel ». Everything of his is kept under the provider's number, so the
 * daily update looks, for each title of his whose number is gone or now names
 * another one, for its whole name in the new list:
 * - borne by one number only: the title goes on under that one;
 * - borne by two (13.3 % of his films, counted on 23 Dec 2026) or by none:
 *   nothing moves, as before. Never a guess;
 * - borne by another copy that was there already, his own only labelled anew
 *   (« Heat (1995) » is now « Heat (1995) 4K »): it stays on the one he chose.
 * A film's name must hold its year (94.9 % do): « Heat » alone may be another
 * film. A series or a channel needs none (0.7 % of his series share a name).
 *
 * The rule of both apps: the PC's base (`xtream-replaced-titles.ts`) and the
 * phone, which has none (`provider-replaced-titles.ts`). In steps, so that a
 * phone's page breathes between two parts of a list.
 *
 * Never through the index: the startup would carry it.
 */
export interface NamedTitle {
    readonly xtreamId: number;
    readonly title: string;
}

export interface ReplacedTitle {
    readonly from: number;
    readonly to: number;
}

/** « Heat (1995) », « Heat [1995] », « Heat 1995 (MULTI) ». */
const NAMED_YEAR =
    /[([]\s*(?:19|20)\d{2}\s*[)\]]|(?:19|20)\d{2}\s*(?:[([][^)\]]*[)\]]\s*)*$/;

/** The whole name, its language and its year included; spaces and case apart. */
export function wholeTitleKey(title: string): string {
    return title.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function namesItsYear(title: string): boolean {
    return NAMED_YEAR.test(title);
}

/** The same title, its quality or its tags apart; another film has another. */
function onlyRelabelled(title: string, now: string | undefined): boolean {
    const key = duplicateTitleKey(now);
    return key !== '' && key === duplicateTitleKey(title);
}

/** Where his lost titles went; `found` and `missing` hold what he had. */
export interface SettledTitles<His> {
    readonly replaced: readonly ReplacedTitle[];
    readonly found: readonly (readonly [number, His])[];
    /** Gone, and named by no number, or by two. */
    readonly missing: readonly (readonly [number, His])[];
}

/**
 * His titles the new list no longer has under their number. In this order:
 * `look` through the whole new list when a name is `searched`, then `settle`
 * with the names the numbers found `alone` had until now.
 */
export class LostTitles<His extends { readonly title: string }> {
    private readonly lost: readonly (readonly [number, His])[];
    /** What the new list calls the numbers of his it still holds. */
    private readonly listed = new Map<number, string>();
    /** The numbers that bear each name looked for, in the new list. */
    private readonly bearers = new Map<string, Set<number>>();

    /** `now`: the rows of the new list that bear one of his numbers. */
    constructor(
        type: 'live' | 'movie' | 'series',
        his: ReadonlyMap<number, His>,
        now: Iterable<NamedTitle>
    ) {
        const sameName = new Set<number>();
        for (const { xtreamId, title } of now) {
            const mine = his.get(xtreamId);
            if (!mine) continue;
            this.listed.set(xtreamId, title);
            if (wholeTitleKey(mine.title) === wholeTitleKey(title))
                sameName.add(xtreamId);
        }
        this.lost = [...his].filter(([xtreamId]) => !sameName.has(xtreamId));
        for (const [, { title }] of this.lost) {
            const name = wholeTitleKey(title);
            if (name && (type !== 'movie' || namesItsYear(title)))
                this.bearers.set(name, new Set());
        }
    }

    get size(): number {
        return this.lost.length;
    }

    get searched(): boolean {
        return this.bearers.size > 0;
    }

    /** The new list, whole or part by part. */
    look(rows: Iterable<NamedTitle>): void {
        for (const { xtreamId, title } of rows)
            this.bearers.get(wholeTitleKey(title))?.add(xtreamId);
    }

    /** The numbers that are the only one to bear a name looked for. */
    alone(): Set<number> {
        const alone = new Set<number>();
        for (const numbers of this.bearers.values())
            if (numbers.size === 1) for (const one of numbers) alone.add(one);
        return alone;
    }

    /** `before`: the name each of those had until now, if it was there already. */
    settle(before: Iterable<NamedTitle>): SettledTitles<His> {
        const names = new Map<number, string>();
        for (const { xtreamId, title } of before)
            names.set(xtreamId, wholeTitleKey(title));

        const replaced: ReplacedTitle[] = [];
        const found: (readonly [number, His])[] = [];
        const missing: (readonly [number, His])[] = [];
        for (const one of this.lost) {
            const [xtreamId, { title }] = one;
            const name = wholeTitleKey(title);
            const numbers = this.bearers.get(name);
            const to = numbers?.size === 1 ? [...numbers][0] : undefined;
            if (to !== undefined) {
                if (
                    names.get(to) === name &&
                    onlyRelabelled(title, this.listed.get(xtreamId))
                )
                    continue;
                replaced.push({ from: xtreamId, to });
                found.push(one);
            } else if (!this.listed.has(xtreamId)) {
                missing.push(one);
            }
            // Else its number is still listed, and its name nowhere else:
            // only relabelled.
        }
        return { replaced, found, missing };
    }
}

/** A series' episodes, as its sheet numbers them. */
export interface SheetEpisodes {
    readonly ids: ReadonlySet<number>;
    /** Under `season:number`; null: two episodes share it. */
    readonly byNumber: ReadonlyMap<string, number | null>;
}

/**
 * Ideas 126 and 159: a series found again has other episode numbers too, that
 * only its sheet says. An episode is the same under the same season and number.
 */
export function sheetEpisodes(seasons: unknown): SheetEpisodes {
    const ids = new Set<number>();
    const byNumber = new Map<string, number | null>();
    // Some providers send a list of seasons in place of the record.
    for (const season of Object.values((seasons ?? {}) as object)) {
        if (!Array.isArray(season)) continue;
        for (const episode of season as Array<Record<string, unknown>>) {
            const id = Number(episode?.['id']);
            if (!Number.isSafeInteger(id) || id <= 0) continue;
            ids.add(id);
            const key = `${Number(episode['season'])}:${Number(episode['episode_num'])}`;
            byNumber.set(key, byNumber.has(key) ? null : id);
        }
    }
    return { ids, byNumber };
}

/** The same from the provider's answer; one that cannot be read has none. */
export function answerEpisodes(answer: string): SheetEpisodes {
    let sheet: { readonly episodes?: unknown } | null = null;
    try {
        sheet = JSON.parse(answer);
    } catch {
        // None.
    }
    return sheetEpisodes(sheet?.episodes);
}
