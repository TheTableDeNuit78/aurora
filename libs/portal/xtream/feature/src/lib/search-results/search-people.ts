import {
    computed,
    effect,
    inject,
    Injectable,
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
import { SEARCH_PAUSE_MS } from './search-held-answer';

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
    /** Typed letter by letter, another may come (`injectTypedByLetter`). */
    readonly typing: Signal<boolean>;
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

/** The last answer, for the page opened again on its term. */
@Injectable({ providedIn: 'root' })
class PeopleLastFound {
    found: {
        readonly term: string;
        readonly people: readonly TmdbPersonSearchResult[];
    } | null = null;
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
    const answer = signal<readonly TmdbPersonSearchResult[] | null>(null);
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

    /**
     * 5-RECHERCHE-REVENUE-TELE-ET-PHOTO-TARD-F3: until TMDB answers this
     * page, whom it found for the same name the last time. Come after the
     * list, the photo pushed it down.
     */
    const memory = inject(PeopleLastFound);
    const before = memory.found;
    const people = computed(
        () =>
            answer() ??
            (before && before.term === term() && isTmdbReady()
                ? before.people
                : [])
    );

    // The page's first name is asked at once: Back from a person's page
    // finds them where they were.
    let pause = 0;
    effect((onCleanup) => {
        const wanted = term();
        if (!wanted || !isTmdbReady()) return;
        // Off the PC: a thumb takes longer than the pause between two
        // letters. Once none follows, it has waited enough.
        if (page.typing()) {
            pause = 0;
            return;
        }
        let current = true;
        const timer = setTimeout(async () => {
            pause = SEARCH_PAUSE_MS;
            try {
                const found = await injector
                    .get(TmdbEnrichmentService)
                    .findPeople(wanted);
                if (!current) return;
                memory.found = { term: wanted, people: found };
                // Above a list already read, they would push it.
                if (!page.isScrolled()) answer.set(found);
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
            people: people(),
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
