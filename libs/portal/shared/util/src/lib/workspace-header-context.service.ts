import { Injectable, signal } from '@angular/core';
import { WorkspaceHeaderCommandMetadata } from './workspace-view-command.types';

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
     * channel to dock). Disables the header button and its palette command,
     * so neither entry point promises something the host would refuse.
     */
    disabled?: () => boolean;
    run: () => void;
    palette?: WorkspaceHeaderCommandMetadata;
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
    readonly action = signal<WorkspaceHeaderAction | null>(null);
    readonly phoneAction = signal<WorkspacePhoneBarAction | null>(null);

    setAction(action: WorkspaceHeaderAction): void {
        this.action.set(action);
    }

    clearAction(id?: string): void {
        if (id && this.action()?.id !== id) {
            return;
        }

        this.action.set(null);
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
