import { signal } from '@angular/core';
import { followPhoneOrientation, standPhoneUp } from './controls-orientation';

/**
 * Owns the fullscreen lifecycle for a player surface: tracks the current
 * fullscreen state, listens for `fullscreenchange`, and toggles fullscreen on
 * the target element. The component keeps the capability gating and the
 * label/icon derivation; this helper only deals with the browser API.
 */
export class ControlsFullscreen {
    readonly isFullscreen = signal(false);
    /** While in fullscreen on a phone: the screen follows the phone. */
    private stopFollowing: (() => void) | null = null;

    private readonly onFullscreenChange = () => {
        this.sync();
        this.followOrientation();
        this.onChange?.();
    };

    constructor(
        private readonly target: () => HTMLElement | null,
        private readonly onChange?: () => void
    ) {
        if (typeof document !== 'undefined') {
            document.addEventListener(
                'fullscreenchange',
                this.onFullscreenChange
            );
        }
    }

    sync(): void {
        const target = this.target();
        this.isFullscreen.set(
            Boolean(
                target &&
                typeof document !== 'undefined' &&
                document.fullscreenElement === target
            )
        );
    }

    canFullscreen(): boolean {
        const target = this.target();
        return (
            typeof document !== 'undefined' &&
            Boolean(target?.requestFullscreen) &&
            Boolean(document.exitFullscreen)
        );
    }

    async toggle(): Promise<void> {
        const target = this.target();
        if (!target || !this.canFullscreen()) {
            return;
        }
        if (document.fullscreenElement === target) {
            await this.leave();
            return;
        }
        try {
            await target.requestFullscreen();
        } catch {
            return;
        }
    }

    /**
     * 3R-TEL-COUCHE-SORTIE-BOUTON-F5: on the phone, the screen held lying
     * stands up before fullscreen is left (`standPhoneUp`), so the app comes
     * back upright; a leave that fails lies it down again.
     */
    private async leave(): Promise<void> {
        const lieAgain = await standPhoneUp(document.defaultView);
        try {
            await document.exitFullscreen();
        } catch {
            lieAgain();
        }
    }

    dispose(): void {
        if (typeof document !== 'undefined') {
            document.removeEventListener(
                'fullscreenchange',
                this.onFullscreenChange
            );
        }
        this.stopFollowing?.();
        this.stopFollowing = null;
    }

    /**
     * 3R-TEL-GRAND-COUCHE-SEUL-F5 (C420 B): entering fullscreen, the phone's
     * screen is locked lying down (`controls-orientation.ts`; refused, it
     * follows the phone as before); leaving it, the lock is lifted.
     */
    private followOrientation(): void {
        if (this.isFullscreen() && !this.stopFollowing) {
            this.stopFollowing = followPhoneOrientation(
                typeof window === 'undefined' ? null : window
            );
        } else if (!this.isFullscreen() && this.stopFollowing) {
            this.stopFollowing();
            this.stopFollowing = null;
        }
    }
}
