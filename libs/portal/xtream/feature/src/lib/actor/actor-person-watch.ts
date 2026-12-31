import {
    computed,
    effect,
    inject,
    type Signal,
    signal,
    untracked,
} from '@angular/core';
import {
    type ActorFilmographyCredit,
    NetworkStatusService,
} from '@iptvnator/services';
import { createCappedMetadataWait } from '@iptvnator/ui/components';
import { askUntilBack } from '../detail-failure-watch';
import { ActorPeopleKept, type ActorPerson } from './actor-people-kept';
import { ActorsMet } from './actors-met';

/** How long the spinner waits for TMDB, whose requests have no time limit. */
export const ACTOR_WAIT_MS = 8000;

const NO_CREDITS: ActorFilmographyCredit[] = [];

/** What the page does of its own with its person. */
export interface ActorPersonHost {
    /** Another person opens; `known`: shown before, so drawn at once. */
    opened(personId: number, known: boolean): void;
    /** TMDB's answer is drawn. */
    came(): void;
}

/**
 * The person of the actor page: the one shown last at once, TMDB's answer
 * behind. Called in an injection context (the page's component).
 *
 * DEFAUT-ACTEUR-ROND-SANS-FIN (C676 A; Hugo, 24 Dec 2026 at 18:13): with the
 * Internet cut, TMDB may stay silent for minutes. Past {@link ACTOR_WAIT_MS}
 * the page says so instead of its spinner, and asks again by itself; an
 * answer that comes late still draws it.
 */
export function watchActorPerson(
    personId: Signal<number>,
    host: ActorPersonHost
) {
    const people = inject(ActorPeopleKept);
    const met = inject(ActorsMet);
    const network = inject(NetworkStatusService);
    const person = signal<ActorPerson | null>(null);
    const asking = signal(true);
    const isLoading = createCappedMetadataWait(asking, personId, ACTOR_WAIT_MS);
    /** The person did not come; TMDB off, none ever does and nothing is said. */
    const failed = computed(() => !isLoading() && !person() && people.canAsk());

    const ask = async (id: number): Promise<void> => {
        const answer = await people.read(id);
        if (id !== personId()) return;
        person.set(answer);
        asking.set(false);
        if (answer) host.came();
    };
    effect(() => {
        const id = personId();
        if (!Number.isInteger(id) || id <= 0) return;
        const last = people.last(id);
        person.set(last);
        asking.set(!last);
        untracked(() => host.opened(id, last !== null));
        void ask(id);
    });
    // Asked again while the page fails, without its spinner.
    effect((onCleanup) => {
        if (!failed()) return;
        onCleanup(askUntilBack(() => void ask(personId()), network));
    });

    return {
        profile: computed(() => person()?.profile ?? null),
        filmography: computed(() => person()?.filmography ?? NO_CREDITS),
        /** Their photo and name, as clicked; TMDB off, the page says nothing. */
        known: computed(() => (people.canAsk() ? met.known(personId()) : null)),
        isLoading,
        failed,
    };
}
