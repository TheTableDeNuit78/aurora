import { DestroyRef, inject } from '@angular/core';

/**
 * Pauses every playing `<video>` and `<audio>` of the page — HTML5/hls.js,
 * Video.js, ArtPlayer and the radio all play through one. A pause, not a
 * stop: the element keeps its source and position, so play resumes there.
 * Returns how many were playing.
 */
export function pauseMediaElements(root: ParentNode = document): number {
    let paused = 0;
    for (const media of Array.from(
        root.querySelectorAll<HTMLMediaElement>('video, audio')
    )) {
        if (!media.paused) {
            media.pause();
            paused += 1;
        }
    }
    return paused;
}

/**
 * Aurora's close button hides the window in the notification area (Windows,
 * main-process `close-to-tray.service.ts`). What was playing pauses with it:
 * a film left running behind a hidden window kept its sound and the
 * provider's connection (Hugo, D243 in the old Aurora). Embedded MPV pauses
 * in its own session controller; external MPV/VLC have their own windows.
 * Call from an injection context, like `startAppMenuActions`.
 */
export function startHiddenToTrayPause(): void {
    const lifetime = inject(DestroyRef);
    const unsubscribe = window.electron?.onWindowHiddenToTray?.(() => {
        pauseMediaElements();
    });
    if (unsubscribe) lifetime.onDestroy(unsubscribe);
}
