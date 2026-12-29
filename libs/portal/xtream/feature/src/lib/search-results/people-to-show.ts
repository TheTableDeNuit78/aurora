import type { TmdbPersonSearchResult } from '@iptvnator/services';
import { normalizeTitle, searchTextForms } from '@iptvnator/shared/interfaces';

/** Votes of their best-known title: a name typed whole asks for few. */
const VOTES_FOR_A_WHOLE_NAME = 100;
/** « nolan »: a part of a name, for people everybody knows. */
const VOTES_FOR_A_PART = 1000;
/** What else may hold that part: a surname is rare there, a word is not. */
const OTHERS_BESIDE_A_PART = 1;
/** « cage », « ford »: words too, but whose people are looked for a lot. */
const OTHERS_BESIDE_A_STAR = 6;
const POPULARITY_OF_A_STAR = 3;
const PEOPLE_SHOWN = 3;
/** Next to the best known, a namesake of the family nobody looks for. */
const SHARE_OF_THE_FIRST = 1 / 4;

type NameHeld = 'whole' | 'part';

/** « DISNEY+ » is « disney », « Samuel L. Jackson » has three words. */
function wordsOf(text: string): string[] {
    return searchTextForms(text)
        .spaced.split(/[^\p{L}\p{N}\p{M}]+/u)
        .filter(Boolean);
}

function holdsWords(words: readonly string[], held: readonly string[]) {
    return ` ${words.join(' ')} `.includes(` ${held.join(' ')} `);
}

/**
 * How a name answers what is typed: whole, its last word perhaps only begun
 * (« jason sta »), or in part — its end (« de funes »), or its start from two
 * words on (« samuel l »). Never a first name alone: « max », « lucy » and
 * « barbie » are titles before they are people.
 */
function nameHeld(
    typed: readonly string[],
    name: readonly string[]
): NameHeld | null {
    if (typed.length === 0 || typed.length > name.length) return null;
    const last = typed.length - 1;
    const readsFrom = (start: number, lastBegun: boolean) =>
        typed.every((word, index) =>
            lastBegun && index === last
                ? name[start + index].startsWith(word)
                : name[start + index] === word
        );
    if (typed.length > 1 && readsFrom(0, true)) {
        return typed.length === name.length ? 'whole' : 'part';
    }
    return readsFrom(name.length - typed.length, false) ? 'part' : null;
}

/** Their title with the most votes, and how many it has. */
export function bestKnownTitle(person: TmdbPersonSearchResult): {
    readonly title: string;
    readonly votes: number;
} {
    return (person.known_for ?? []).reduce(
        (best, known) => {
            const votes = known.vote_count ?? 0;
            return votes > best.votes
                ? { title: known.title ?? known.name ?? '', votes }
                : best;
        },
        { title: '', votes: 0 }
    );
}

/**
 * Idea 116: the people whose name is typed in the search, the best known
 * first; nobody for what is a title or a word before it is a name. Each
 * number comes from TMDB's answers for 119 names and 142 titles, against the
 * search of a real account (23 Dec 2026): « blade », « bond » and « disney »
 * show nobody there, « nolan » and « cage » do.
 *
 * `found`: the names of every row the search found for this very term, the
 * channels among them — « disney » is a word because of them.
 */
export function peopleToShow(
    term: string,
    people: readonly TmdbPersonSearchResult[],
    found: readonly string[]
): TmdbPersonSearchResult[] {
    if (people.length === 0) return [];
    const typed = wordsOf(term);
    const wanted = normalizeTitle(term);
    const isTitle = found.some((title) => normalizeTitle(title) === wanted);
    const holding = found
        .map((title) => ({ key: normalizeTitle(title), words: wordsOf(title) }))
        .filter(({ words }) => holdsWords(words, typed));

    const isLookedFor = (person: TmdbPersonSearchResult, name: string[]) => {
        const others = new Set(
            holding
                .filter(({ words }) => !holdsWords(words, name))
                .map(({ key }) => key)
        ).size;
        return (
            others <= OTHERS_BESIDE_A_PART ||
            ((person.popularity ?? 0) >= POPULARITY_OF_A_STAR &&
                others <= OTHERS_BESIDE_A_STAR)
        );
    };

    const known = people
        .map((person) => ({ person, votes: bestKnownTitle(person).votes }))
        .filter(({ person, votes }) => {
            if (!person.profile_path) return false;
            const name = wordsOf(person.name);
            const held = nameHeld(typed, name);
            return held === 'whole'
                ? votes >= VOTES_FOR_A_WHOLE_NAME
                : held === 'part' &&
                      !isTitle &&
                      votes >= VOTES_FOR_A_PART &&
                      isLookedFor(person, name);
        });
    const popularity = ({ person }: (typeof known)[number]) =>
        person.popularity ?? 0;
    // Votes alone put Scott before Clint Eastwood, popularity alone Dove
    // before James Cameron: together, 31 of 34 surnames start with the one
    // looked for (24 with the votes alone).
    const fame = (entry: (typeof known)[number]) =>
        popularity(entry) * Math.sqrt(entry.votes);
    const least = Math.max(0, ...known.map(popularity)) * SHARE_OF_THE_FIRST;
    return known
        .filter((entry) => popularity(entry) >= least)
        .sort((a, b) => fame(b) - fame(a))
        .slice(0, PEOPLE_SHOWN)
        .map(({ person }) => person);
}
