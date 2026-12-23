import { signal } from '@angular/core';
import type { MatSnackBar, MatSnackBarRef } from '@angular/material/snack-bar';
import {
    XTREAM_NEW_TITLES_KEYS,
    XTREAM_NEW_TITLES_URL,
    xtreamNewTitlesText,
    type XtreamNewTitles,
} from '@iptvnator/services';
import { firstValueFrom } from 'rxjs';

/** A new titles' toast on screen (C369 2 B). */
export interface NewTitlesOnScreen {
    /** Its words now say these titles: a later pass's added. */
    say(titles: XtreamNewTitles): void;
    /**
     * Once it is gone: true when Hugo closed it — « Voir » or the cross —,
     * false when a playback or another toast did, once that toast is gone.
     */
    readonly gone: Promise<boolean>;
}

function sum(a: XtreamNewTitles, b: XtreamNewTitles): XtreamNewTitles {
    return { movies: a.movies + b.movies, series: a.series + b.series };
}

/**
 * 3R-NOUVEAUTES-NOTIF, then 3R-NOUVEAUTES-MESSAGE-RESTE (C369 2 B; Hugo,
 * 5 Dec 2026 at 19:51: « go »): the passes' new titles, one toast at a time,
 * never an avalanche. Titles that come while their toast waits join it; while
 * it shows, its words count them too. It stays until Hugo closes it; closed
 * by anything else — a playback that starts, another toast of the app —, it
 * comes back with all its titles once that toast is gone and `ready` has
 * resolved (nothing plays). A `ready` that never resolves — the app's
 * injector destroyed — shows nothing, ever.
 */
export class XtreamNewTitlesAnnouncer {
    /** New titles whose toast has not opened yet. */
    private unshown: XtreamNewTitles | null = null;
    /** The toast on screen and every title it says. */
    private onScreen: {
        readonly toast: NewTitlesOnScreen;
        titles: XtreamNewTitles;
    } | null = null;
    /** The toast's turn, until Hugo closed it. */
    private notices: Promise<void> = Promise.resolve();

    /**
     * True while a message waits or shows: a pass's titles join it, and its
     * page's list (3R-NOUVEAUTES-ECRAN, `keepXtreamNewTitles`).
     */
    get holding(): boolean {
        return this.onScreen !== null || this.unshown !== null;
    }

    announce(
        titles: XtreamNewTitles,
        ready: () => Promise<void>,
        show: (titles: XtreamNewTitles) => Promise<NewTitlesOnScreen | null>
    ): void {
        const shown = this.onScreen;
        if (shown) {
            shown.titles = sum(shown.titles, titles);
            shown.toast.say(shown.titles);
            return;
        }
        if (this.unshown) {
            this.unshown = sum(this.unshown, titles);
            return;
        }
        this.unshown = titles;
        this.notices = this.notices
            .then(() => this.turn(ready, show))
            .catch(() => undefined);
    }

    private async turn(
        ready: () => Promise<void>,
        show: (titles: XtreamNewTitles) => Promise<NewTitlesOnScreen | null>
    ): Promise<void> {
        for (;;) {
            // As a reload whose wait failed: said all the same.
            await ready().catch(() => undefined);
            const held = this.unshown;
            if (!held) return;
            const toast = await show(held).catch(() => null);
            // A pass that ended while it opened: its titles in it too.
            const titles = this.unshown ?? held;
            this.unshown = null;
            if (!toast) return;
            if (titles !== held) toast.say(titles);
            const shown = { toast, titles };
            this.onScreen = shown;
            const byHim = await toast.gone.catch(() => true);
            this.onScreen = null;
            if (byHim) return;
            this.unshown = shown.titles;
        }
    }
}

/** What the toast needs of the app. */
export interface NewTitlesToastDeps {
    readonly snackBar: { resolve(): Promise<MatSnackBar> };
    readonly translate: {
        instant(key: string, params?: Record<string, string | number>): unknown;
    };
    readonly router: { navigateByUrl(url: string): Promise<boolean> };
    /** Resolves once something plays — at once if something does. */
    readonly whenPlaying: () => Promise<void>;
}

/**
 * Opens the new titles' toast: no duration, « Voir » opens the « Nouveautés »
 * page (`XTREAM_NEW_TITLES_URL`), the cross closes it; a playback that starts
 * closes it, never over a film. Null when the snack-bar's chunk or the
 * toast's could not load — logged without the titles.
 */
export async function openXtreamNewTitlesToast(
    deps: NewTitlesToastDeps,
    titles: XtreamNewTitles
): Promise<NewTitlesOnScreen | null> {
    let bar: MatSnackBar;
    let component: typeof import('./xtream-new-titles-toast.component').XtreamNewTitlesToastComponent;
    try {
        [bar, { XtreamNewTitlesToastComponent: component }] = await Promise.all(
            [
                deps.snackBar.resolve(),
                import('./xtream-new-titles-toast.component'),
            ]
        );
    } catch (error) {
        console.error(
            'Could not open the new titles toast:',
            error instanceof Error ? error.name : 'error'
        );
        return null;
    }
    const words = signal(xtreamNewTitlesText(deps.translate, titles));
    let byHim = false;
    const ref: MatSnackBarRef<unknown> = bar.openFromComponent(component, {
        data: {
            text: words.asReadonly(),
            viewLabel: String(
                deps.translate.instant(`${XTREAM_NEW_TITLES_KEYS}.VIEW`)
            ),
            closeLabel: String(deps.translate.instant('CLOSE')),
            close: () => {
                byHim = true;
                ref.dismiss();
            },
        },
        // It stays until « Voir » or the cross (0: Material never closes it).
        duration: 0,
    });
    ref.onAction().subscribe(() => {
        byHim = true;
        void deps.router.navigateByUrl(XTREAM_NEW_TITLES_URL);
    });
    let open = true;
    void deps.whenPlaying().then(() => {
        if (open) ref.dismiss();
    });
    const gone = firstValueFrom(ref.afterDismissed()).then(async () => {
        open = false;
        if (byHim) return true;
        // Another toast took its place: back once that one is gone.
        const other = bar._openedSnackBarRef;
        if (other && other !== ref)
            await firstValueFrom(other.afterDismissed()).catch(() => undefined);
        return false;
    });
    return {
        say: (all) => words.set(xtreamNewTitlesText(deps.translate, all)),
        gone,
    };
}
