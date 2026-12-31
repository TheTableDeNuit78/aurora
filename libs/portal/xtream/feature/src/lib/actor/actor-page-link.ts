import { inject, Injector } from '@angular/core';
import { type Params, Router } from '@angular/router';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { TmdbEnrichmentService } from '@iptvnator/services';
import { type ActorMember, ActorsMet } from './actors-met';

/** The way to an actor's page, from a sheet as from the search. */
export interface ActorPageLink {
    /**
     * Nothing without an account, or for a person TMDB does not know. Their
     * photo and their name go with the click (`ActorsMet`).
     */
    open(member: ActorMember, queryParams?: Params): void;
    /**
     * 5-FICHES-ACTEUR-AVANT-LE-CLIC-F4: the person rested on, or pressed —
     * their TMDB answer and their page's code, asked before the click.
     */
    prefetch(personId: number | undefined): void;
}

/** Must run in an injection context. */
export function injectActorPageLink(): ActorPageLink {
    const router = inject(Router);
    const injector = inject(Injector);
    const xtreamStore = inject(XtreamStore);
    const met = inject(ActorsMet);

    return {
        open(member, queryParams) {
            const playlistId = xtreamStore.currentPlaylist()?.id;
            const personId = member.tmdbPersonId;
            if (!playlistId || !personId) {
                return;
            }
            met.meet(personId, member);
            const commands = [
                '/workspace/xtreams',
                playlistId,
                'actor',
                personId,
            ];
            void (queryParams
                ? router.navigate(commands, { queryParams })
                : router.navigate(commands));
        },
        prefetch(personId) {
            if (!xtreamStore.currentPlaylist()?.id || !personId) {
                return;
            }
            // Asked for only here: a page opens without it.
            injector.get(TmdbEnrichmentService).askPersonAhead(personId);
            // The very chunk its route loads; a failure is left to the click.
            void import('./xtream-actor-route.component').catch(
                () => undefined
            );
        },
    };
}
