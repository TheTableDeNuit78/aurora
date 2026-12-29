import { inject, Injectable, signal, type Signal } from '@angular/core';

/**
 * APK-MOBILE.md, 4.24: in the phone app, a channel cut while the screen was off,
 * or by a call, opens again on the same player (`followPhoneLive`). Its engine
 * starts by the settings: what was picked for the channel is to be asked again.
 */
@Injectable({ providedIn: 'root' })
export class ChannelTunedAgain {
    private readonly said = signal<{ readonly title: string } | null>(null);
    /** The last one, by its title; another object each time. */
    readonly last = this.said.asReadonly();

    say(title: string | undefined): void {
        if (title) this.said.set({ title });
    }
}

/**
 * Read in an effect: true once, each time the channel of that title was opened
 * again. An injection context.
 */
export function channelTunedAgain(title: Signal<string | null>): () => boolean {
    const { last } = inject(ChannelTunedAgain);
    let seen: object | null = null;
    return () => {
        const again = last();
        const anew = again !== seen && again?.title === title();
        seen = again;
        return anew;
    };
}
