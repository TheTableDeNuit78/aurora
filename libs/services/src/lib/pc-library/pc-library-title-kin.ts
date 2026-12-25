/** A name as it is compared: its words, and the number of its film apart. */
interface ReadName {
    readonly words: readonly string[];
    readonly numbers: readonly number[];
    /** Its only number stands between words: « Mission Impossible 4 Ghost Protocol ». */
    readonly subtitled: boolean;
    /** A number is said to be one: « épisode I ». */
    readonly episode: boolean;
}

/** What a film TMDB proposes is called. */
export interface ProposedFilm {
    readonly title?: string;
    readonly original_title?: string;
    readonly release_date?: string;
}

const ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
/** What introduces the number of a film: one spelling has it, not all. */
const PART = /^(?:episode|chapitre|chapter)$/;
/** « Fast and Furious », « Fast & Furious ». */
const AND = /^(?:and|et)$/;
/** What TMDB adds to a saga's name: « Star Wars - Saga ». */
const SAGA = /^(?:saga|collection)$/;

/**
 * « 5 », « V »: the number of a film. A letter alone is one at the end of the
 * name or after « épisode » only: « V for Vendetta », « I, Robot ».
 */
function numberOf(words: readonly string[], at: number): number | null {
    const word = words[at];
    if (/^\d{1,2}$/.test(word)) return Number(word);
    const roman = ROMANS.indexOf(word.toUpperCase()) + 1;
    const placed =
        word.length > 1 ||
        (at > 0 && (at === words.length - 1 || PART.test(words[at - 1])));
    return roman > 0 && placed ? roman : null;
}

function read(name: string): ReadName {
    const all = name
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
    const words: string[] = [];
    const numbers: number[] = [];
    let before = 0;
    let episode = false;
    all.forEach((word, at) => {
        const number = numberOf(all, at);
        if (number !== null) {
            numbers.push(number);
            before = words.length;
            episode ||= at > 0 && PART.test(all[at - 1]);
        } else if (!PART.test(word) && !AND.test(word)) words.push(word);
    });
    const subtitled =
        numbers.length === 1 && before > 0 && words.length > before;
    return { episode, numbers, subtitled, words };
}

const sameWords = (
    one: Pick<ReadName, 'words'>,
    other: Pick<ReadName, 'words'>
): boolean => one.words.join('') === other.words.join('');

/** Whole words of `long`, in a row: « ch'tis » is « chtis », « saw » not « chainsaw ». */
function holds(long: ReadName, short: ReadName): boolean {
    const sought = short.words.join('');
    return long.words.some((_, from) => {
        let row = '';
        for (const word of long.words.slice(from)) {
            row += word;
            if (row.length >= sought.length) break;
        }
        return row === sought;
    });
}

const namesOf = ({ original_title, title }: ProposedFilm): ReadName[] =>
    [title, original_title].filter((name): name is string => !!name).map(read);

const share = (some: readonly number[], others: readonly number[]): boolean =>
    some.some((number) => others.includes(number));

/** A file that writes no year may be of any. */
const inItsYear = ({ release_date }: ProposedFilm, year?: number): boolean =>
    !year || Math.abs(Number(release_date?.slice(0, 4)) - year) <= 1;

/**
 * Whether a film TMDB proposes for a file's name may be that film:
 * - `same`: it bears that very name, or that of a saga's first film for its
 *   « 1 » (« Transformers 1 »);
 * - `kin`: one of the two names holds the other (« John Wick 4 », « John
 *   Wick : Chapitre 4 »). A sequel is told by its number or by a name of its
 *   own: « Godzilla 2 » is no film called « Godzilla », « Mission Impossible 4
 *   Ghost Protocol » is « Mission: Impossible - Ghost Protocol »;
 * - `null`: another film, by its name, its number or its year.
 *
 * It proves nothing alone: the length does (`PcLibraryFilmByLength`), or a
 * name said whole (`pcLibrarySaysWhole`).
 */
export function pcLibraryKinOf(
    { title, year }: { readonly title: string; readonly year?: number },
    film: ProposedFilm
): 'kin' | 'same' | null {
    if (!inItsYear(film, year)) return null;
    const file = read(title);
    const names = namesOf(film);
    const numbered = file.numbers.length > 0;
    const isFirst = file.numbers.length === 1 && file.numbers[0] === 1;
    if (
        numbered &&
        names.some(
            ({ numbers }) => numbers.length > 0 && !share(numbers, file.numbers)
        )
    ) {
        return null;
    }
    const isSame = names.some(
        (name) =>
            sameWords(name, file) &&
            (share(name.numbers, file.numbers) ||
                (name.numbers.length === 0 && (!numbered || isFirst)))
    );
    if (isSame) return 'same';
    if (isFirst) return null;
    const isKin = names.some(
        (name) =>
            (holds(name, file) || holds(file, name)) &&
            (!numbered ||
                name.numbers.length > 0 ||
                name.words.length > file.words.length ||
                (file.subtitled && sameWords(name, file)))
    );
    return isKin ? 'kin' : null;
}

/**
 * Whether a file's name says all of a film's, its number aside: « Star Wars La
 * Menace fantôme » is « Star Wars, épisode I - La Menace fantôme », and « Star
 * Wars L'Empire contre-attaque » the film of that title in the saga « Star
 * Wars ». Asked of the films `pcLibraryKinOf` keeps: a number the file writes
 * is theirs. Such a name proves the film alone, as the very name does: TMDB's
 * length was 3 to 11 minutes away from these files.
 */
export function pcLibrarySaysWhole(
    title: string,
    film: ProposedFilm,
    saga = ''
): boolean {
    const file = read(title);
    const sagaWords = read(saga).words.filter((word) => !SAGA.test(word));
    return namesOf(film).some((name) =>
        name.numbers.length > 0
            ? name.episode && name.subtitled && sameWords(name, file)
            : sagaWords.length > 0 &&
              sameWords({ words: [...sagaWords, ...name.words] }, file)
    );
}

/**
 * Whether two films bear one name, their numbers aside. « James Bond Casino
 * Royale » says whole the one of 2006, in the saga: it may be that of 1967,
 * which is in none.
 */
export function pcLibraryAreNamesakes(
    one: ProposedFilm,
    other: ProposedFilm
): boolean {
    const names = namesOf(other);
    return namesOf(one).some((name) =>
        names.some((another) => sameWords(name, another))
    );
}

/**
 * Those of a saga's films that a file TMDB could not tell may be. It is no
 * answer, a doubt: wider than `pcLibraryKinOf`, for « Star Wars 1 » may be
 * « Star Wars, épisode I ». Those that bear its name or its number first:
 * « Saw » is no « Saw II ».
 */
export function pcLibraryMayBe<T extends ProposedFilm>(
    { title, year }: { readonly title: string; readonly year?: number },
    films: readonly T[],
    saga = ''
): readonly T[] {
    const file = read(title);
    const possible = films.filter((film) => inItsYear(film, year));
    const named = possible.filter(
        (film) =>
            pcLibraryKinOf({ title }, film) === 'same' ||
            pcLibrarySaysWhole(title, film, saga) ||
            namesOf(film).some(
                (name) => share(name.numbers, file.numbers) && holds(name, file)
            )
    );
    return named.length > 0
        ? named
        : possible.filter((film) => pcLibraryKinOf({ title }, film) === 'kin');
}

/** What TMDB is asked: a saga's first film bears no « 1 » there. */
export function pcLibrarySoughtName(title: string): string {
    return title.replace(/ (?:I|1)$/i, '');
}
