import { Injectable } from '@angular/core';
import type { TmdbEnrichedCastMember } from '@iptvnator/shared/interfaces';
import type { ActorKnown } from '@iptvnator/ui/shared-portals';

/** A sheet's cast member, or a person the search found. */
export type ActorMember = Pick<
    TmdbEnrichedCastMember,
    'name' | 'profileUrl' | 'tmdbPersonId'
>;

/**
 * Whom the viewer clicked on: the sheet and the search show their photo and
 * their name before their page opens, which draws them in its first picture.
 * It was a spinner alone until TMDB answered, at each first visit
 * (5-ACTEUR-PAGE-VIDE-ATTEND-INTERNET-F6: 155 ms once, 110 of them waiting).
 *
 * Apart from `ActorPeopleKept`, which comes with the page's own code.
 */
@Injectable({ providedIn: 'root' })
export class ActorsMet {
    private readonly met = new Map<number, ActorKnown>();

    meet(personId: number, { name, profileUrl }: ActorMember): void {
        this.met.set(personId, { name, photoUrl: profileUrl ?? null });
    }

    /** Null for a page opened by its address. */
    known(personId: number): ActorKnown | null {
        return this.met.get(personId) ?? null;
    }
}
