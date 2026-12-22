import { computed, Injectable, signal } from '@angular/core';

/**
 * Where the top bar holds one line and a sheet can run under it: from this
 * width (barre.md § 1.5), or on a phone held upright, whose bar is one 56px
 * line laid on the sheet's image (3R-TEL-ENTETE-2-F5, `fiche-film.html`'s
 * `.entete.sur-image`; the query is the shell's `TOUCH_PHONE_MEDIA`). A
 * narrow window with a mouse wraps its bar: the sheet stays below it.
 */
export const SHEET_UNDER_BAR_MEDIA =
    '(min-width: 641px), (hover: none) and (pointer: coarse) and (max-width: 699px)';

/**
 * The bar's band (`--workspace-bar-band`, `WORKSPACE_BAR_HEIGHT`): the watched
 * mark counts as under the bar once it is less than this far from the
 * window's top.
 */
export const SHEET_BAR_BAND = 90;

/**
 * Does a sheet (a film's, a series', an actor's…) run under the top bar?
 *
 * C263 a (Hugo, 1 Dec 2026 at 03:31: « autour de retour, il y a une petite
 * bande qui est pas la bonne couleur ou ne doit pas être là. Du coup, tu vois
 * la séparation entre la fiche, la zone retour et tout en haut. »): the sheet
 * started under the bar and its Back pill, three layers. It now runs under
 * them, its image up to the window's top, as the home page's showcase. The
 * sheet lives in the shared UI and the bar in the workspace, which it cannot
 * import (Nx boundaries): this root service is the one both reach.
 */
@Injectable({ providedIn: 'root' })
export class SheetUnderBarService {
    private readonly sheets = signal<ReadonlySet<object>>(new Set());
    private readonly images = signal<ReadonlySet<object>>(new Set());

    /**
     * True while a sheet that can run under the bar is open, on a window
     * wide enough or a phone held upright.
     */
    readonly active = computed(() => this.counted(this.sheets()));
    /**
     * True while only a sheet's image is under the bar, its text still below
     * it: the bar can drop its background.
     */
    readonly imageUnderBar = computed(() => this.counted(this.images()));
    /**
     * T-TEL-MINI-LECTEUR: the owners whose mark has left the page (a sheet
     * kept aside behind the phone's mini-player), read again on `recheck()`.
     */
    private readonly marks = new Map<object, Element>();
    private readonly aside = signal<ReadonlySet<object>>(new Set());

    /** A sheet left or came back without being destroyed: count again. */
    recheck(): void {
        const aside = new Set<object>();
        this.marks.forEach((mark, owner) => {
            if (!mark.isConnected) {
                aside.add(owner);
            }
        });
        this.aside.set(aside);
    }

    private counted(owners: ReadonlySet<object>): boolean {
        const aside = this.aside();
        return Array.from(owners).some((owner) => !aside.has(owner));
    }

    /**
     * Reports `owner`'s sheet while `SHEET_UNDER_BAR_MEDIA` holds, and whether
     * `mark` — one pixel at the top of the hero's text (3R-FICHE-DEFILE; the
     * whole hero, before, kept the bar clear while the summary ran under it)
     * — is still below the bar's band. Returns the function that stops and
     * clears it.
     */
    watch(owner: object, mark: Element): () => void {
        const view = mark.ownerDocument.defaultView;
        if (
            typeof view?.matchMedia !== 'function' ||
            typeof view.IntersectionObserver !== 'function'
        ) {
            return () => undefined;
        }
        const fits = view.matchMedia(SHEET_UNDER_BAR_MEDIA);
        let imageLeft = false;
        const decide = () => {
            this.sheets.update((set) => toggled(set, owner, fits.matches));
            this.images.update((set) =>
                toggled(set, owner, fits.matches && imageLeft)
            );
        };
        const observer = new view.IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    imageLeft = entry.isIntersecting;
                }
                decide();
            },
            { rootMargin: `-${SHEET_BAR_BAND}px 0px 0px 0px` }
        );
        observer.observe(mark);
        fits.addEventListener('change', decide);
        decide();
        this.marks.set(owner, mark);
        return () => {
            observer.disconnect();
            fits.removeEventListener('change', decide);
            this.sheets.update((set) => toggled(set, owner, false));
            this.images.update((set) => toggled(set, owner, false));
            if (this.marks.get(owner) === mark) {
                this.marks.delete(owner);
                this.aside.update((set) => toggled(set, owner, false));
            }
        };
    }
}

/** `set` with `owner` in or out; the same set when nothing changes. */
function toggled(
    set: ReadonlySet<object>,
    owner: object,
    present: boolean
): ReadonlySet<object> {
    if (set.has(owner) === present) {
        return set;
    }
    const next = new Set(set);
    if (present) {
        next.add(owner);
    } else {
        next.delete(owner);
    }
    return next;
}
