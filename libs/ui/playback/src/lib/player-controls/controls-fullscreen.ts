import { signal } from '@angular/core';
import { followPhoneOrientation } from './controls-orientation';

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
        try {
            if (document.fullscreenElement === target) {
                await document.exitFullscreen();
            } else {
                await target.requestFullscreen();
            }
        } catch {
            return;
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
     * 3R-TEL-LECTEUR-COUCHE-SEUL-F5: entering fullscreen, the lock Chrome
     * puts on the screen's orientation is lifted once (`controls-orientation.ts`);
     * leaving it, the watch ends.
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
