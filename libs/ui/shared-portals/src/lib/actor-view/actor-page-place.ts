import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import type { ActorKindFilter } from './actor-view.utils';

/** Where an actor's page was left. */
export interface ActorPagePlace {
    readonly scope: 'portal' | 'global';
    readonly allKind: ActorKindFilter;
    readonly iptvKind: ActorKindFilter;
    readonly bioOpen: boolean;
    readonly top: number;
    /** « Dans ton IPTV », pushed sideways. */
    readonly rail: number;
}

/**
 * 5-ACTEUR-RETOUR-EN-HAUT-F4 (Hugo, 18 Nov 2026 at 02:13, of the home page:
 * « quand je clique sur une fiche de film et que je fais retour je retourne
 * pas au j'y etais mais pas loin »): back from a film, an actor's page opened
 * again at its top, on « Ce compte » and « Tout », the biography cut.
 *
 * The page scrolls in a box of its own and goes with its route: the shell's
 * memory (`WorkspaceScrollMemoryService`) knows nothing of it. Its place is
 * noted when a navigation starts, the page still there, under the id of the
 * navigation that showed it, as Angular's `RouterScroller` does: a Back to
 * that entry gives it, a new visit opens at the top. Seven small values each:
 * none is ever dropped. The TV keeps its own way.
 */
@Injectable({ providedIn: 'root' })
export class ActorPagePlaces {
    private readonly left = new Map<number, ActorPagePlace>();
    private entry = 0;
    private note: () => ActorPagePlace | null = () => null;
    /** The place of the page a Back opens; null: a new visit. */
    back: ActorPagePlace | null = null;

    constructor() {
        const root = inject(DOCUMENT).documentElement;
        inject(Router).events.subscribe((event) => {
            if (event instanceof NavigationEnd) this.entry = event.id;
            if (!(event instanceof NavigationStart)) return;
            const place = this.note();
            if (place) this.left.set(this.entry, place);
            const back = event.restoredState?.navigationId ?? -1;
            const tv = root.classList.contains('tv-shell');
            this.back = (tv ? null : this.left.get(back)) ?? null;
        });
    }

    /** The page on screen says where it stands; call what is returned when it goes. */
    watch(note: () => ActorPagePlace | null): () => void {
        this.note = note;
        return () => {
            if (this.note === note) this.note = () => null;
        };
    }
}
