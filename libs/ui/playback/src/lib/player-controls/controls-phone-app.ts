import { ElementRef, Signal, effect } from '@angular/core';
import { phoneApp, takePhoneBack } from '@iptvnator/shared/interfaces';

/** What the phone app is told of the controls. */
interface PhoneAppControls {
    readonly controlsAreVisible: Signal<boolean>;
    readonly canSeek: Signal<boolean>;
    readonly dock: Signal<ElementRef<HTMLElement> | undefined>;
    readonly menus: { readonly anyOpen: Signal<boolean> };
}

const SEEK_BAR = '.player-controls__slider--timeline';

/**
 * Room for a finger above and below the bar (28 px high on a phone), and for
 * the 8 px the dock still has to climb when it starts to show.
 */
export const SEEK_BAR_ROOM = 10;

/**
 * In the phone app, the player's controls and Android's Back
 * (`PhoneBack.java`): an open panel (⚙) takes it, and closes alone; while the
 * controls show, a finger on the seek bar is the bar's, even at both ends,
 * where Android's Back starts. An injection context; nothing in a browser.
 */
export function followPhoneApp(
    controls: PhoneAppControls,
    closeMenus: () => void
): void {
    const app = phoneApp();
    if (!app) {
        return;
    }
    effect((onCleanup) => {
        if (controls.menus.anyOpen()) {
            onCleanup(takePhoneBack(closeMenus));
        }
    });
    effect((onCleanup) => {
        const dock = controls.dock()?.nativeElement;
        if (!dock || !controls.controlsAreVisible() || !controls.canSeek()) {
            return;
        }
        // Says its size once at the start, then as the phone turns.
        const observer = new ResizeObserver(() => {
            const bar = dock.querySelector(SEEK_BAR)?.getBoundingClientRect();
            if (bar?.height) {
                app.tell(
                    'keepEdges',
                    bar.top - SEEK_BAR_ROOM,
                    bar.bottom + SEEK_BAR_ROOM
                );
            }
        });
        observer.observe(dock);
        onCleanup(() => {
            observer.disconnect();
            app.tell('keepEdges');
        });
    });
}
