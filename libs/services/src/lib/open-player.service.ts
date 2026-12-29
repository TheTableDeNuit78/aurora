import { computed, Injectable, signal, type Signal } from '@angular/core';

/**
 * Whether a player is open: the whole screen on a phone, in its page on a PC,
 * or small over the app. The mini-player's service knows it, in
 * `@iptvnator/ui/playback`, which loads with the first player: the shell asks
 * here, without that library.
 */
@Injectable({ providedIn: 'root' })
export class OpenPlayerService {
    private readonly source = signal<Signal<boolean>>(signal(false));

    readonly isOpen = computed(() => this.source()());

    /** The one who knows says it from now on. */
    follow(isOpen: Signal<boolean>): void {
        this.source.set(isOpen);
    }
}
