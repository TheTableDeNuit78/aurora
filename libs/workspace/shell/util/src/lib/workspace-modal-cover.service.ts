import { computed, inject, Injectable, signal } from '@angular/core';
import { WorkspaceShellContextDrawerService } from './workspace-shell-context-drawer.service';

/** A surface over the page; `close` is its own way out, when it has one. */
interface PageHold {
    readonly close?: () => void;
}

/**
 * Is something modal over the whole page, so that a shortcut must not act on
 * the page behind it?
 *
 * Two surfaces do that: the phone context drawer, and a surface that holds
 * the page while it is up — Aurora's loading screen (`role="dialog"`,
 * `aria-modal`, over the whole window; its « Annuler » is the way out).
 * Ctrl/Cmd+F under that screen opened the search, and the loading paused
 * (29 Nov 2026, seen in the app by window 1); Ctrl/Cmd+R opened the history
 * the same way, Ctrl/Cmd+K and +P opened their panels over it (all three
 * gone since: 3R-ENLEVER-CTRL-R-F4, 3R-PALETTE-CTRL-K-SUPPRIMER-F1, C215 a),
 * and the help key its dialog.
 *
 * The shortcuts that act on the page — Ctrl/Cmd+F and the help key —
 * read `covered()`. F5 reads `held()` and does nothing under a held
 * page (choice C195 b, 3B-CHARGEMENT-C194C): an open drawer does not stop it.
 * The Back gestures already stand still under any open
 * dialog (`WorkspaceBackGesturesService`); Android's back asks the surface to
 * close (`closeTop`, `phone-back-closes.ts`). Material dialogs keep
 * IPTVnator's own rules: they are not counted here.
 *
 * Root-provided, like the drawer it reads.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceModalCoverService {
    private readonly drawer = inject(WorkspaceShellContextDrawerService);
    private readonly holds = signal<readonly PageHold[]>([]);

    /** A surface holds the page (the drawer is not counted). */
    readonly held = computed(() => this.holds().length > 0);

    /**
     * The drawer is open, or a surface holds the page. A plain read, not a
     * `computed`: it is asked once per key press, and it stays reactive when
     * a template or a `computed` calls it.
     */
    covered(): boolean {
        return this.drawer.isOpen() || this.held();
    }

    /**
     * The page is held until the returned release runs; a second run of the
     * same release does nothing, and each surface holds on its own. `close`
     * is what `closeTop` runs: the surface then releases the page itself.
     */
    hold(close?: () => void): () => void {
        const mine: PageHold = { close };
        this.holds.update((holds) => [...holds, mine]);
        return () =>
            this.holds.update((holds) => holds.filter((one) => one !== mine));
    }

    /**
     * Closes the last surface that says how. None does while the loading
     * screen's chunk is on its way: nothing happens then.
     */
    closeTop(): void {
        const [top] = this.holds()
            .filter((one) => one.close)
            .slice(-1);
        top?.close?.();
    }
}
