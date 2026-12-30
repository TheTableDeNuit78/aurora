import { signal, untracked } from '@angular/core';

export interface ControlsFeedbackView {
    readonly icon?: string;
    readonly label: string;
    /**
     * Smaller, beside the label: how far a slide goes. With an icon, what is
     * on the channel it aims at; empty when that is not known.
     */
    readonly detail?: string;
    readonly key: number;
    /** It takes the place of one still on screen: it does not fade in. */
    readonly again: boolean;
    /** On screen for as long as a finger slides: it does not fade yet. */
    readonly held?: boolean;
}

/** How long it stays, its fade included. */
const FLASH_MS = 700;

/**
 * Transient feedback overlay shown when the user adjusts volume/seek/mute via
 * keyboard. Caller calls flash() with an icon + label; auto-clears after the
 * given duration. A finger that slides holds it instead, until it lifts.
 */
export class ControlsFeedback {
    readonly current = signal<ControlsFeedbackView | null>(null);

    private timer: number | null = null;
    private nextKey = 0;

    flash(icon: string, label: string, durationMs = FLASH_MS): void {
        const again = untracked(this.current) !== null;
        this.nextKey += 1;
        this.current.set({ icon, label, key: this.nextKey, again });
        this.clearIn(durationMs);
    }

    /** Shows it until `letGo` or `clear`; called again, it changes in place. */
    hold(shown: Pick<ControlsFeedbackView, 'icon' | 'label' | 'detail'>): void {
        this.dispose();
        if (!untracked(this.current)?.held) this.nextKey += 1;
        this.current.set({
            ...shown,
            key: this.nextKey,
            again: true,
            held: true,
        });
    }

    /** What is held now fades like any other. */
    letGo(): void {
        const view = untracked(this.current);
        if (!view?.held) return;
        this.current.set({ ...view, held: false });
        this.clearIn(FLASH_MS);
    }

    /** What is held goes at once; one that already fades is left alone. */
    clear(): void {
        if (untracked(this.current)?.held) this.current.set(null);
    }

    dispose(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }

    private clearIn(durationMs: number): void {
        this.dispose();
        this.timer = window.setTimeout(() => {
            this.current.set(null);
            this.timer = null;
        }, durationMs);
    }
}
