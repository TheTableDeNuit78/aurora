import {
    DestroyRef,
    effect,
    ElementRef,
    inject,
    type Signal,
    untracked,
} from '@angular/core';
import {
    AccountFullCheckService,
    type AccountFullPlaylist,
} from './account-full-check.service';

/** What a click on the fiche would start, and on which account. */
export interface FichePlace {
    readonly playlist: () => AccountFullPlaylist | null | undefined;
    /** The fiche can start something from the provider (never a file on this PC). */
    readonly startable: Signal<boolean>;
}

/**
 * 5-LECTEUR-F5: a fiche asks how many places its account uses before the
 * click (`AccountFullCheckService.askAhead`) — once when what it can start is
 * there, then again, when that answer is too old, as the pointer or the
 * keyboard reaches one of its buttons. Never on a timer: a fiche left open
 * asks its provider nothing. Call it in the fiche component's constructor.
 */
export function askPlaceAhead(fiche: FichePlace): void {
    const check = inject(AccountFullCheckService);
    const page = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

    effect(() => {
        const playlist = fiche.playlist();
        if (playlist && fiche.startable()) {
            untracked(() => check.askAhead(playlist));
        }
    });

    const reached = (event: Event) => {
        if (
            event.target instanceof Element &&
            event.target.closest('button') &&
            untracked(fiche.startable)
        ) {
            check.askAhead(untracked(fiche.playlist));
        }
    };
    page.addEventListener('pointerover', reached, { passive: true });
    page.addEventListener('focusin', reached);
    inject(DestroyRef).onDestroy(() => {
        page.removeEventListener('pointerover', reached);
        page.removeEventListener('focusin', reached);
    });
}
