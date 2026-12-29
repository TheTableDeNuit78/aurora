import {
    extractSeasonFromTitle,
    SEASON_WORD_ALTERNATIVES,
    titleLanguagePrefix,
} from '@iptvnator/shared/interfaces';

/** What the name of a file, or of a folder, says of a film or a series. */
export interface NamedTitle {
    readonly title: string;
    readonly year?: number;
    /** Written as releases are: « Dune (2021) », « Dune.2021.1080p ». */
    readonly release: boolean;
}

export interface NamedEpisode {
    readonly seriesTitle: string;
    /** The series' own. */
    readonly year?: number;
    readonly season: number;
    readonly episode: number;
    /** '' when the name says no more than its number. */
    readonly title: string;
}

/** Neither a letter nor a digit there: a word on its own. */
const ALONE_BEFORE = '(?<![\\p{L}\\p{N}])';
const ALONE_AFTER = '(?![\\p{L}\\p{N}])';

/** No title has these words: the first one ends it. */
const RELEASE_TAG = new RegExp(
    `${ALONE_BEFORE}(?:` +
        [
            '\\d{3,4}[pi]',
            '\\d{3,4}x\\d{3,4}',
            '[48]k(?:light)?',
            'uhd',
            'f?hd(?:light|rip|tv|cam)?',
            'hdr(?:10)?(?:\\+|plus)?',
            '[xh][ .]?26[45]',
            'hevc',
            'av1',
            'xvid',
            'divx',
            '10-?bits?',
            'blu-?ray',
            '(?:bd|br|tv|dvd|web)-?rip',
            'web-?dl',
            'dvd(?:scr|r)?',
            'remux',
            'multi',
            'vf[fiq2]?',
            'vostfr',
            'vost',
            '(?:true|sub)french',
            'dts(?:-?hd)?',
            'e?ac-?3',
            'ddp?[ .]?[257][ .]1',
            'aac',
            'atmos',
        ].join('|') +
        `)${ALONE_AFTER}`,
    'giu'
);

/**
 * Said beside a release tag, but a title may have them too: « The French
 * Dispatch ». They only leave its end, before a tag or shouted: « FRENCH ».
 */
const MAYBE_TAGS: ReadonlySet<string> = new Set([
    'amzn',
    'custom',
    'dsnp',
    'dv',
    'english',
    'extended',
    'french',
    'hybrid',
    'imax',
    'internal',
    'nf',
    'proper',
    'remastered',
    'repack',
    'unrated',
    'vo',
    'web',
]);

const YEAR = new RegExp(`${ALONE_BEFORE}((?:19|20)\\d{2})${ALONE_AFTER}`, 'gu');

/** « {tmdb-438631} », « [tmdbid=438631] »: Plex, Jellyfin and Radarr's own. */
const TMDB_IN_NAME = /[[{(]tmdb(?:id)?[-=: ](\d+)[\]})]/i;
const IDS_IN_NAME = /[[{(](?:tmdb|imdb|tvdb)(?:id)?[-=: ][^\]})]*[\]})]/gi;
const EDITION_IN_NAME = /\{edition-[^}]*\}/gi;

/** The site or the team that signs before the title. */
const SITE_FIRST = /^\s*(?:\[[^\]]*\.[^\]]*\]|www\.[\w.-]+\s+-)\s*/i;
/** Never « [REC] 2 »: a letter must follow. */
const TEAM_FIRST = /^\s*\[[^\]]*\][\s._-]*(?=\p{L})/u;
/** « FR - Lost », as a provider writes it: `titleLanguagePrefix` says when. */
const LANGUAGE_FIRST = /^\s*(?:\([^)]*\)|[^\s-]+\s+[-–—])\s*/u;

const EPISODE_WORDS = '(?:[ée]pisodes?|episodio|folge|[ée]p|e)';
const EPISODE_CODES: readonly RegExp[] = [
    new RegExp(
        `${ALONE_BEFORE}s(\\d{1,4})[\\s._-]*${EPISODE_WORDS}[\\s._-]*(\\d{1,4})(?!\\d)`,
        'iu'
    ),
    new RegExp(
        `${ALONE_BEFORE}(?:${SEASON_WORD_ALTERNATIVES})[\\s._-]*(\\d{1,2})` +
            `[\\s._,-]*${EPISODE_WORDS}[\\s._-]*(\\d{1,4})(?!\\d)`,
        'iu'
    ),
    // Two digits at least: « 4x4 » is a film.
    new RegExp(`${ALONE_BEFORE}(\\d{1,2})x(\\d{2,3})${ALONE_AFTER}`, 'iu'),
];
/** What a season's folder leaves to say: « Épisode 5 », or « 05 - Nom ». */
const EPISODE_IN_SEASON: readonly RegExp[] = [
    new RegExp(
        `${ALONE_BEFORE}${EPISODE_WORDS}[\\s._-]*(\\d{1,3})${ALONE_AFTER}`,
        'iu'
    ),
    /^(\d{1,3})(?=$|[\s._-])/,
];
/** « Dark 12 », « Dark - 12 - Nom »: in a season's folder too. */
const LONE_NUMBER = /(?<=[\s._-])\d{1,3}(?=$|[\s._-]|v\d)/gi;
/** « Épisode 2 »: its number again, not its name. */
const ONLY_NUMBERED = new RegExp(`^${EPISODE_WORDS}[\\s._-]*\\d{1,4}$`, 'iu');
/** « S01E01E02 », « S01E01-02 », « S01E01v2 »: still the first one. */
const AFTER_CODE = /^(?:[\s._-]*e\d{1,4}|-\d{2,3}|v\d)+(?![\p{L}\p{N}])/iu;

const SPECIALS_FOLDER = new RegExp(
    `^(?:specials?|hors[\\s._-]s[ée]rie|(?:${SEASON_WORD_ALTERNATIVES}|s)[\\s._-]*0+)$`,
    'iu'
);
const SEASON_IN_FOLDER = new RegExp(
    `(?<![\\p{L}\\p{N}'’])(?:(?:${SEASON_WORD_ALTERNATIVES})[\\s._-]*\\d{1,2}|s\\d{1,2})${ALONE_AFTER}.*$`,
    'iu'
);

/** The number TMDB knows it by, when the name says it. */
export function tmdbIdInName(name: string): number | undefined {
    const id = Number(TMDB_IN_NAME.exec(name)?.[1]);
    return id > 0 ? id : undefined;
}

/** The season a folder holds, 0 for the specials, `null` for any other. */
export function seasonOfFolder(name: string): number | null {
    return SPECIALS_FOLDER.test(name.trim()) ? 0 : extractSeasonFromTitle(name);
}

/**
 * « Saison 1 », which names no series: the folder it is in does. Not
 * « Lost.S01.1080p ».
 */
export function isSeasonOnly(name: string): boolean {
    return (
        seasonOfFolder(name) !== null &&
        (SPECIALS_FOLDER.test(name.trim()) ||
            !/[\p{L}\p{N}]/u.test(name.replace(SEASON_IN_FOLDER, '')))
    );
}

/** One title written two ways: « Mr. Robot », « mr robot ». */
export function isSameTitle(a: string, b: string): boolean {
    return letters(a) === letters(b);
}

/** `name`: the file's without its extension, or a folder's. */
export function titleInName(name: string): NamedTitle {
    const text = withoutSignature(name);
    // Never the first word: a name is not made of tags alone.
    const tag = [...text.matchAll(RELEASE_TAG)].find(({ index }) => index > 0);
    const tagAt = tag?.index ?? text.length;
    const said = releaseYear(text.slice(0, tagAt));
    const release = !!tag || !!said?.bracketed;
    // « (2010) Film »: the title comes after its year.
    const raw =
        said?.bracketed && said.at <= 1
            ? text.slice(said.at + 5, tagAt)
            : text.slice(0, said?.at ?? tagAt);
    const title =
        withoutMaybeTags(readable(raw), {
            beforeTag: !!tag && !said,
            mayBeEmpty: false,
            shouted: isShouted(text),
        }) ||
        readable(text) ||
        name;
    return { release, title, ...(said ? { year: said.year } : {}) };
}

/**
 * The episode a file's name says, `null` for a film. `folders`: the names of
 * those it is in, the nearest first — « Lost/Saison 1/05 - Nom.mkv ».
 */
export function episodeInName(
    name: string,
    folders: readonly string[]
): NamedEpisode | null {
    const text = withoutSignature(name);
    const found = episodeCode(text, folders[0] ?? '');
    if (!found) return null;
    const { at, end, episode, season } = found;
    const before = text.slice(0, at);
    const own = /[\p{L}\p{N}]/u.test(before) ? titleInName(before) : null;
    const folder = seriesOfFolders(folders);
    // Written as its folder writes it: « lost.s02e05 » is of « Lost » too.
    const ofFolder = !own || (!!folder && isSameTitle(folder.title, own.title));
    const seriesTitle =
        (ofFolder ? folder?.title : own.title) ?? readable(text);
    const year = own?.year ?? (ofFolder ? folder?.year : undefined);
    return {
        episode,
        season,
        seriesTitle,
        title: episodeTitle(text.slice(end), isShouted(text)),
        ...(year ? { year } : {}),
    };
}

function episodeCode(text: string, folder: string) {
    for (const code of EPISODE_CODES) {
        const said = [...text.matchAll(new RegExp(code, 'giu'))].map(
            (found) => ({
                at: found.index,
                end: found.index + found[0].length,
                episode: Number(found[2]),
                season: Number(found[1]),
            })
        );
        if (said.length > 0) {
            const [{ at, episode, season }] = said;
            // « FR - Lost - S01E01 - FR - Lost - S01E01 »: said twice, its own
            // name comes after the last one.
            const again = said.filter(
                (other) => other.episode === episode && other.season === season
            );
            return { at, end: again[again.length - 1].end, episode, season };
        }
    }
    const season = seasonOfFolder(folder);
    if (season === null) return null;
    for (const code of EPISODE_IN_SEASON) {
        const found = code.exec(text);
        if (found) {
            return {
                at: found.index,
                end: found.index + found[0].length,
                episode: Number(found[1]),
                season,
            };
        }
    }
    const [tag] = text.matchAll(RELEASE_TAG);
    const lone = [
        ...text.slice(0, tag?.index ?? text.length).matchAll(LONE_NUMBER),
    ];
    // « The 100 - 12 »: the one after a dash, or else the last.
    const number =
        lone.find(({ index }) => /-[\s._]*$/.test(text.slice(0, index))) ??
        lone.at(-1);
    return number
        ? {
              at: number.index,
              end: number.index + number[0].length,
              episode: Number(number[0]),
              season,
          }
        : null;
}

/** A season's folder may name its series too: « Lost.S01.1080p ». */
function seriesOfFolders(folders: readonly string[]): NamedTitle | null {
    const folder = folders.slice(0, 2).find((name) => !isSeasonOnly(name));
    return folder ? titleInName(folder.replace(SEASON_IN_FOLDER, '')) : null;
}

function episodeTitle(afterCode: string, shouted: boolean): string {
    const text = afterCode.replace(AFTER_CODE, '');
    const [tag] = text.matchAll(RELEASE_TAG);
    const title = withoutMaybeTags(
        readable(text.slice(0, tag?.index ?? text.length)),
        { beforeTag: !!tag, mayBeEmpty: true, shouted }
    );
    // « S01E02.2019.1080p »: the series' year, not a name.
    return /^(?:19|20)\d{2}$/.test(title) || ONLY_NUMBERED.test(title)
        ? ''
        : title;
}

/**
 * The last year before the tags, the bracketed one first: « 2001 A Space
 * Odyssey 1968 », « Blade Runner 2049 (2017) ». Never the first word, which
 * is the title (« 1917 »), nor a year still to come (« 2049 »).
 */
function releaseYear(
    text: string
): { at: number; bracketed: boolean; year: number } | null {
    const years = [...text.matchAll(YEAR)]
        .map(({ 0: digits, index }) => ({
            at: index,
            bracketed:
                /[([{]/.test(text[index - 1] ?? '') &&
                /[)\]}]/.test(text[index + 4] ?? ''),
            year: Number(digits),
        }))
        .filter(
            ({ at, bracketed, year }) =>
                (bracketed || /[\p{L}\p{N}]/u.test(text.slice(0, at))) &&
                year <= new Date().getFullYear() + 1
        );
    const bracketed = years.filter((year) => year.bracketed);
    return bracketed.at(-1) ?? years.at(-1) ?? null;
}

function withoutSignature(name: string): string {
    const text = name
        .normalize('NFC')
        .replace(IDS_IN_NAME, '')
        .replace(EDITION_IN_NAME, '')
        .replace(SITE_FIRST, '')
        .replace(TEAM_FIRST, '')
        .trim();
    const title = titleLanguagePrefix(text)
        ? text.replace(LANGUAGE_FIRST, '')
        : text;
    return title || text || name;
}

/** « Up.[Là-haut].2009 »; never « [REC] 2 », which starts by it. */
const ASIDE = /(?<=[\p{L}\p{N}].*)\[[^\]]*\]/gu;
const EDGES = /^[\s\-–—.,+)\]}]+|[\s\-–—,+([{]+$/gu;

/**
 * « Mr.Robot » → « Mr Robot », « S.W.A.T.2017 » → « S.W.A.T. 2017 ». Its edges
 * go first: « Dune.Part.Two ( » has no space of its own.
 */
function readable(text: string): string {
    const spaced = text
        .replace(/_/g, ' ')
        .replace(ASIDE, '')
        .replace(EDGES, '');
    const words = /\s/.test(spaced)
        ? // « Les.Tuche 3 » has both; « Mr. Nobody » and « S.W.A.T. 2 » stay.
          spaced.replace(/(?<=[\p{L}\p{N}]{2})\.(?=[\p{L}\p{N}]{2})/gu, ' ')
        : spaced.replace(
              /(?<![\p{L}\p{N}])(?:\p{L}\.){2,}(?:\p{L}(?![\p{L}\p{N}]))?|\./gu,
              (dots) => (dots === '.' ? ' ' : `${dots} `)
          );
    return words
        .replace(/\s+/g, ' ')
        .replace(EDGES, '')
        .replace(/(?<=[\p{L}\p{N}]{2})\.+$/u, '');
}

function withoutMaybeTags(
    title: string,
    {
        beforeTag,
        mayBeEmpty,
        shouted,
    }: { beforeTag: boolean; mayBeEmpty: boolean; shouted: boolean }
): string {
    const words = title.split(' ');
    // « 1923.S01E03.FRENCH », all in capitals: a language, not a name.
    if (mayBeEmpty && words.every((word) => isMaybeTag(word))) return '';
    while (words.length > (mayBeEmpty ? 0 : 1)) {
        const last = words[words.length - 1];
        const said = beforeTag || (!shouted && isShouted(last));
        if (!said || !isMaybeTag(last)) break;
        words.pop();
    }
    return words.join(' ').replace(/[\s\-–—,+([{]+$/u, '');
}

const isMaybeTag = (word: string): boolean =>
    MAYBE_TAGS.has(word.toLowerCase());

const isShouted = (text: string): boolean =>
    text === text.toUpperCase() && text !== text.toLowerCase();

const letters = (text: string): string =>
    // NFD: « Amélie » is « Amelie » too, its accent on its own.
    text
        .normalize('NFD')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '');
