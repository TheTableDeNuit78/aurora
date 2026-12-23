import {
    classifyTitleLanguage,
    normalizeTitleKeys,
    titleLanguageLabel,
    titleYearsCompatible,
    type AccountTakeoverCandidate,
    type AccountTakeoverType,
} from '@iptvnator/shared/interfaces';
import { bracketedYear } from './title-sources.operations';
import { namesItsYear, wholeTitleKey } from './xtream-title-names';

/** One row of the new catalog; a title listed in two categories comes twice. */
export interface TakeoverRow extends AccountTakeoverCandidate {
    readonly contentId: number;
    readonly type: AccountTakeoverType;
    readonly tmdbId: number | null;
}

export interface WantedTitle {
    readonly type: AccountTakeoverType;
    readonly xtreamId: number;
    readonly title: string;
    readonly tmdbId: number | null;
}

export interface TakeoverMatch {
    /** The one it is, when no other can be. */
    readonly sure: TakeoverRow | null;
    /** The likeliest first, `sure` included. */
    readonly candidates: readonly TakeoverRow[];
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
export class TakeoverMatcher {
    private readonly wanted = new Map<
        WantedTitle,
        {
            base: string;
            year: number | null;
            rows: Map<number, [Rank, TakeoverRow]>;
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

    add(row: TakeoverRow): void {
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

    private keep(title: WantedTitle, rank: Rank, row: TakeoverRow): void {
        const rows = this.wanted.get(title)?.rows;
        const known = rows?.get(row.xtreamId);
        if (rows && (!known || rank < known[0]))
            rows.set(row.xtreamId, [rank, known?.[1] ?? row]);
    }

    match(title: WantedTitle): TakeoverMatch {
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
