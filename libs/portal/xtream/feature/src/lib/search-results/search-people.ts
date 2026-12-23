import {
    computed,
    effect,
    inject,
    Injector,
    linkedSignal,
    signal,
    type Signal,
    untracked,
} from '@angular/core';
import type { SearchFilters } from '@iptvnator/portal/xtream/data-access';
import {
    TmdbEnrichmentService,
    type TmdbPersonSearchResult,
    tmdbProfileUrl,
} from '@iptvnator/services';
import type { TmdbEnrichedCastMember } from '@iptvnator/shared/interfaces';
import {
    type ActorPageLink,
    injectActorPageLink,
} from '../actor/actor-page-link';
import { bestKnownTitle, peopleToShow } from './people-to-show';

/** The typing pauses this long before TMDB is asked: never at each letter. */
export const PEOPLE_PAUSE_MS = 300;
/** Two letters are a channel's (« M6 »), never a name. */
const MIN_LETTERS = 3;

type People = readonly TmdbEnrichedCastMember[];
const NOBODY: People = [];

/** What the row reads of the search page. */
interface SearchedPage {
    /** The term searched, at each letter. */
    readonly term: Signal<string>;
    /** The term the results below are for, null when none answered. */
    readonly answeredTerm: Signal<string | null>;
    /** Those results, channels included. */
    readonly found: Signal<readonly { readonly title: string }[]>;
    readonly filters: Signal<SearchFilters>;
    /** The list is being read, further down than its top. */
    readonly isScrolled: () => boolean;
}

export interface SearchPeople {
    readonly shown: Signal<People>;
    readonly page: ActorPageLink;
}

/** What `peopleToShow` judges, and the term the list below answers. */
interface Judged {
    readonly term: string;
    readonly answered: string | null;
    readonly found: readonly { readonly title: string }[];
    readonly people: readonly TmdbPersonSearchResult[];
}

function asMember(person: TmdbPersonSearchResult): TmdbEnrichedCastMember {
    return {
        name: person.name,
        knownFor: bestKnownTitle(person).title,
        profileUrl: tmdbProfileUrl(person.profile_path),
        tmdbPersonId: person.id,
    };
}

/**
 * Idea 116: « tu tapes « Jason Statham » : sa photo sort en haut des
 * résultats, et un clic ouvre sa fiche ». TMDB is asked once the typing
 * pauses; `peopleToShow` then judges its last answer again at each letter
 * (« jason st », « jason sta »: the photo stays). No TMDB, no network, an
 * error: the search as it is without it.
 */
export function injectSearchPeople(page: SearchedPage): SearchPeople {
    const injector = inject(Injector);
    const answer = signal<readonly TmdbPersonSearchResult[]>([]);
    /** Films and series both left out: nobody plays in a channel. */
    const term = computed(() => {
        const { movie, series } = page.filters();
        const typed = page.term();
        return typed.length >= MIN_LETTERS && (movie || series) ? typed : '';
    });

    /**
     * Read as a signal: the page may open before the settings are there, or
     * before the PC a phone follows lends its TMDB; the name is asked then.
     */
    const isTmdbReady = () => {
        try {
            return untracked(() =>
                injector.get(TmdbEnrichmentService)
            ).isEnabled();
        } catch {
            return false;
        }
    };

    // The page's first name is asked at once: Back from a person's page
    // finds them where they were.
    let pause = 0;
    effect((onCleanup) => {
        const wanted = term();
        if (!wanted || !isTmdbReady()) return;
        let current = true;
        const timer = setTimeout(async () => {
            pause = PEOPLE_PAUSE_MS;
            try {
                const people = await injector
                    .get(TmdbEnrichmentService)
                    .findPeople(wanted);
                // Above a list already read, they would push it.
                if (current && !page.isScrolled()) answer.set(people);
            } catch {
                /* The titles found are there without them. */
            }
        }, pause);
        onCleanup(() => {
            current = false;
            clearTimeout(timer);
        });
    });

    const shown = linkedSignal<Judged, People>({
        source: () => ({
            term: term(),
            answered: page.answeredTerm(),
            found: page.found(),
            people: answer(),
        }),
        computation: (search, previous) => {
            if (!search.term) return NOBODY;
            // As the list below: what is shown stays until it is answered.
            if (search.answered !== search.term) {
                return previous?.value ?? NOBODY;
            }
            return peopleToShow(
                search.term,
                search.people,
                search.found.map(({ title }) => title)
            ).map(asMember);
        },
    });

    return { shown: shown.asReadonly(), page: injectActorPageLink() };
}
