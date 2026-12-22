import {
    computed,
    DestroyRef,
    Injectable,
    signal,
    untracked,
    type Signal,
    type WritableSignal,
} from '@angular/core';

export interface WorkspaceHeaderAction {
    id: string;
    icon: string;
    tooltipKey: string;
    ariaLabelKey: string;
    /** Portal actions belong to one routed playlist section. */
    owner?: { provider: string; playlistId: string; section: string };
    hidesContextPanel?: () => boolean;
    /** Pressed/highlighted state for toggling actions (e.g. the guide). */
    active?: () => boolean;
    /**
     * Whether the action currently cannot run (e.g. the guide with no live
     * channel to dock). Disables the header button, so it never promises
     * something the host would refuse.
     */
    disabled?: () => boolean;
    run: () => void;
}

/**
 * A titled phone screen's own button, at the right of the bar's « ‹ Name »
 * (T-TEL-HISTORIQUE: « Tout vider », as `historique.html:51` draws it). The
 * bar draws it only while it names the screen, on a phone held upright.
 */
export interface WorkspacePhoneBarAction {
    id: string;
    icon: string;
    labelKey: string;
    /** The danger's ink and frame (`.bouton.danger`). */
    danger?: boolean;
    run: () => void;
}

@Injectable({ providedIn: 'root' })
export class WorkspaceHeaderContextService {
    /**
     * One place per open page, the last opened on top. A page kept aside
     * while it plays (the mini-player) keeps its own: with a single place
     * for all, another page took it, emptied it as it left, and the page
     * kept aside came back without its button
     * (3R-DIRECT-RETOUR-BOUTON-GUIDE-PARTI-F4; Hugo, 20 Dec 2026).
     */
    private readonly actionSlots = signal<
        readonly Signal<WorkspaceHeaderAction | null>[]
    >([]);
    readonly action = computed<WorkspaceHeaderAction | null>(() => {
        const slots = this.actionSlots();
        return slots.length > 0 ? slots[slots.length - 1]() : null;
    });
    readonly phoneAction = signal<WorkspacePhoneBarAction | null>(null);

    /** A page's own place for its bar button, gone with the page. */
    openActionSlot(
        page: DestroyRef
    ): WritableSignal<WorkspaceHeaderAction | null> {
        const slot = signal<WorkspaceHeaderAction | null>(null);
        untracked(() => this.actionSlots.update((slots) => [...slots, slot]));
        page.onDestroy(() =>
            untracked(() =>
                this.actionSlots.update((slots) =>
                    slots.filter((other) => other !== slot)
                )
            )
        );
        return slot;
    }

    setPhoneAction(action: WorkspacePhoneBarAction): void {
        this.phoneAction.set(action);
    }

    /** Only the given action: another screen's may already have replaced it. */
    clearPhoneAction(id: string): void {
        if (this.phoneAction()?.id === id) {
            this.phoneAction.set(null);
        }
    }
}
