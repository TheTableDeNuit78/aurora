import { Injectable, signal } from '@angular/core';

/**
 * Whether the TV's bar has something to show since the page opened: a TV
 * plays, or several wait for a pick (5-LANCEMENT-COMPTEURS-REMONTES-F2). Its
 * code comes only then. Loaded « once idle » before, it came in the launch
 * itself, before the first card of the home page, almost always to draw
 * nothing: the page was checked twice more for it.
 *
 * A small file of its own: the first load carries this, not the TV's service.
 */
@Injectable({ providedIn: 'root' })
export class TvBarGate {
    private readonly opened = signal(false);
    /** Never false again: the bar draws nothing by itself once the TV stops. */
    readonly asked = this.opened.asReadonly();

    ask(): void {
        this.opened.set(true);
    }
}
