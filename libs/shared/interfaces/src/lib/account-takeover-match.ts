import type {
    AccountTakeoverCandidate,
    AccountTakeoverChoice,
    AccountTakeoverDoubt,
    AccountTakeoverPreview,
    AccountTakeoverTitle,
    AccountTakeoverType,
} from './account-takeover.interface';
import {
    classifyTitleLanguage,
    titleLanguageLabel,
} from './content-language.util';
import { bracketedYear } from './film-source-match.util';
import { namesItsYear, wholeTitleKey } from './replaced-titles';
import {
    normalizeTitleKeys,
    titleYearsCompatible,
} from './title-normalization.util';

/**
 * Idea 159: how his titles are found in another account. The rule of both
 * apps: the PC's base (`account-takeover.operations.ts`) and the phone, which
 * has none (`provider-account-takeover.ts`).
 *
 * Never through the index: the startup would carry it. Loops, not `flatMap`:
 * the web app builds this library for ES2018.
 */

/** An episode's number on the new account is known once its sheet opens. */
export const EPISODE_TO_NUMBER = 1_000_000_000_000_000;

/** One row of the new catalog; a title listed in two categories comes twice. */
export interface TakeoverRow extends AccountTakeoverCandidate {
    readonly type: AccountTakeoverType;
    readonly tmdbId: number | null;
}

export interface WantedTitle {
    readonly type: AccountTakeoverType;
    readonly xtreamId: number;
    readonly title: string;
    readonly tmdbId: number | null;
}

export interface TakeoverMatch<Row extends TakeoverRow> {
    /** The one it is, when no other can be. */
    readonly sure: Row | null;
    /** The likeliest first, `sure` included. */
    readonly candidates: readonly Row[];
}

const CANDIDATES_SHOWN = 8;

/** How close a title is: the whole name, then TMDB's number, then the name. */
const enum Rank {
    WholeNameAndTmdb,
    WholeName,
    Tmdb,
    NameYearLanguage,
    NameLanguage,
    Name,
}

function read(title: string) {
    const { base, trailingYear } = normalizeTitleKeys(title);
    return { base, year: trailingYear ?? bracketedYear(title) };
}

function sameLanguage(a: string, b: string): boolean {
    return (
        titleLanguageLabel(a).language === titleLanguageLabel(b).language ||
        (classifyTitleLanguage(a) === 'french-tagged' &&
            classifyTitleLanguage(b) === 'french-tagged')
    );
}

/**
 * Finds his titles in another account's catalog, read once whatever their
 * number: a search per title would take 0.74 s each (idea 159).
 */
export class TakeoverMatcher<Row extends TakeoverRow> {
    private readonly wanted = new Map<
        WantedTitle,
        {
            base: string;
            year: number | null;
            rows: Map<number, [Rank, Row]>;
        }
    >();
    private readonly byKey = new Map<string, WantedTitle[]>();

    constructor(titles: readonly WantedTitle[]) {
        for (const title of titles) {
            const { base, year } = read(title.title);
            this.wanted.set(title, { base, year, rows: new Map() });
            this.index(
                `${title.type}|whole|${wholeTitleKey(title.title)}`,
                title
            );
            if (base) this.index(`${title.type}|base|${base}`, title);
            if (title.tmdbId)
                this.index(`${title.type}|tmdb|${title.tmdbId}`, title);
        }
    }

    private index(key: string, title: WantedTitle): void {
        this.byKey.set(key, [...(this.byKey.get(key) ?? []), title]);
    }

    add(row: Row): void {
        const whole = this.byKey.get(
            `${row.type}|whole|${wholeTitleKey(row.title)}`
        );
        for (const title of whole ?? [])
            this.keep(
                title,
                row.tmdbId && row.tmdbId === title.tmdbId
                    ? Rank.WholeNameAndTmdb
                    : Rank.WholeName,
                row
            );
        if (row.tmdbId)
            for (const title of this.byKey.get(
                `${row.type}|tmdb|${row.tmdbId}`
            ) ?? [])
                this.keep(
                    title,
                    sameLanguage(title.title, row.title)
                        ? Rank.Tmdb
                        : Rank.Name,
                    row
                );
        const { base, year } = read(row.title);
        for (const title of this.byKey.get(`${row.type}|base|${base}`) ?? []) {
            const mine = this.wanted.get(title)?.year ?? null;
            if (!titleYearsCompatible(mine, year)) continue;
            this.keep(
                title,
                !sameLanguage(title.title, row.title)
                    ? Rank.Name
                    : mine !== null && mine === year
                      ? Rank.NameYearLanguage
                      : Rank.NameLanguage,
                row
            );
        }
    }

    private keep(title: WantedTitle, rank: Rank, row: Row): void {
        const rows = this.wanted.get(title)?.rows;
        const known = rows?.get(row.xtreamId);
        if (rows && (!known || rank < known[0]))
            rows.set(row.xtreamId, [rank, known?.[1] ?? row]);
    }

    match(title: WantedTitle): TakeoverMatch<Row> {
        const ranked = [...(this.wanted.get(title)?.rows.values() ?? [])].sort(
            ([a, one], [b, other]) =>
                a - b || one.title.localeCompare(other.title)
        );
        const best = ranked[0]?.[0];
        const alone = ranked.filter(([rank]) => rank === best).length === 1;
        // « Heat » alone may be another film: a film's name must hold its year.
        const proven =
            best === Rank.WholeName
                ? title.type !== 'movie' || namesItsYear(title.title)
                : best === Rank.WholeNameAndTmdb ||
                  best === Rank.Tmdb ||
                  best === Rank.NameYearLanguage;
        return {
            sure: alone && proven ? ranked[0][1] : null,
            candidates: ranked.slice(0, CANDIDATES_SHOWN).map(([, row]) => row),
        };
    }
}

/** One of his titles, and what the new account has for it. */
export interface MatchedTitle<
    Mine extends AccountTakeoverTitle,
    Row extends TakeoverRow,
> {
    readonly mine: Mine;
    readonly match: TakeoverMatch<Row>;
}

/** One of his titles, and the one it goes on as. */
export interface TakeoverPair<Mine, Row> {
    readonly mine: Mine;
    readonly row: Row;
}

const shown = ({
    type,
    xtreamId,
    title,
    posterUrl,
}: AccountTakeoverTitle): AccountTakeoverTitle => ({
    type,
    xtreamId,
    title,
    posterUrl,
});

const offered = ({
    xtreamId,
    title,
    posterUrl,
    category,
}: AccountTakeoverCandidate): AccountTakeoverCandidate => ({
    xtreamId,
    title,
    posterUrl,
    category,
});

/** What would go on, what he must choose, what the new account lacks. */
export function takeoverPreview(
    matches: readonly MatchedTitle<AccountTakeoverTitle, TakeoverRow>[]
): AccountTakeoverPreview {
    const found: AccountTakeoverTitle[] = [];
    const doubtful: AccountTakeoverDoubt[] = [];
    const missing: AccountTakeoverTitle[] = [];
    for (const { mine, match } of matches) {
        if (match.sure) found.push(shown(mine));
        else if (match.candidates.length > 0)
            doubtful.push({
                ...shown(mine),
                candidates: match.candidates.map(offered),
            });
        else missing.push(shown(mine));
    }
    return { found, doubtful, missing };
}

/** The sure ones, and those he chose. */
export function takeoverPairs<
    Mine extends AccountTakeoverTitle,
    Row extends TakeoverRow,
>(
    matches: readonly MatchedTitle<Mine, Row>[],
    choices: readonly AccountTakeoverChoice[]
): TakeoverPair<Mine, Row>[] {
    const keyOf = (type: AccountTakeoverType, xtreamId: number) =>
        `${type}:${xtreamId}`;
    const chosen = new Map(
        choices.map((choice) => [keyOf(choice.type, choice.from), choice.to])
    );
    const pairs: TakeoverPair<Mine, Row>[] = [];
    for (const { mine, match } of matches) {
        // Only one the preview offered: never a number from elsewhere.
        const row =
            match.sure ??
            match.candidates.find(
                ({ xtreamId }) =>
                    xtreamId === chosen.get(keyOf(mine.type, mine.xtreamId))
            );
        if (row) pairs.push({ mine, row });
    }
    return pairs;
}
