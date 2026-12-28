import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    linkedSignal,
    signal,
    type Provider,
    type Signal,
} from '@angular/core';
import type { Channel } from '@iptvnator/shared/interfaces';
import {
    PLAYER_CHANNEL_ZAP,
    type PlayerChannelZapDirection,
    type PlayerChannelZapHost,
} from '../player-controls/player-channel-zap';

/** Two presses closer than this are one walk along the list. */
export const ZAP_BURST_MS = 3_000;

/**
 * DEFAUT-CHAINE-SUIVANTE-EN-RAFALE-F6: « suivant » pressed five times opened
 * five streams one after the other, on an account that often has one place.
 *
 * The first press tunes at once: nothing tells it from a press alone, which
 * must never wait. From the second one in a row, the channels go by with
 * their name and their controls, their stream not asked; the one he stops on
 * is, {@link ZAP_BURST_MS} after the last press.
 *
 * It stands between the player's controls and the page that has the list, so
 * the keyboard, the phone's buttons and the little window all go through it,
 * in every screen that plays channels.
 */
@Injectable()
export class WebPlayerZapBurst {
    private readonly host = inject(PLAYER_CHANNEL_ZAP, {
        optional: true,
        skipSelf: true,
    });
    private pressedAt = Number.NEGATIVE_INFINITY;
    private stopped: ReturnType<typeof setTimeout> | undefined;
    private readonly walks = signal(false);

    /** What the controls are given; null as without a list. */
    readonly zap: PlayerChannelZapHost | null = this.host && {
        zapChannel: (direction) => this.press(this.host, direction),
        canZap: () => this.host?.canZap?.() ?? false,
    };

    constructor() {
        inject(DestroyRef).onDestroy(() => clearTimeout(this.stopped));
    }

    /** The channel for the player: without its address while he walks past. */
    channelOf(channel: Signal<Channel | undefined>) {
        return computed(() => {
            const given = channel();
            return given && this.walks() ? { ...given, url: '' } : given;
        });
    }

    /**
     * The stream really read, for the account's places: those walked past
     * never held one, and the first one's is still ours until the last asks.
     */
    readUrl(streamUrl: Signal<string>): Signal<string> {
        return linkedSignal<{ url: string; walks: boolean }, string>({
            source: () => ({ url: streamUrl(), walks: this.walks() }),
            computation: ({ url, walks }, before) =>
                walks && before ? before.value : url,
        });
    }

    private press(
        host: PlayerChannelZapHost | null,
        direction: PlayerChannelZapDirection
    ): boolean {
        const now = Date.now();
        const quick = now - this.pressedAt < ZAP_BURST_MS;
        if (!host?.zapChannel(direction, quick)) return false;
        this.pressedAt = now;
        if (quick) {
            this.walks.set(true);
            clearTimeout(this.stopped);
            this.stopped = setTimeout(
                () => this.walks.set(false),
                ZAP_BURST_MS
            );
        }
        return true;
    }
}

/** The one of the view being built. */
export const zapBurst = () => inject(WebPlayerZapBurst);

/** For the player's view: its controls zap through {@link WebPlayerZapBurst}. */
export function provideWebPlayerZapBurst(): Provider[] {
    return [
        WebPlayerZapBurst,
        {
            provide: PLAYER_CHANNEL_ZAP,
            useFactory: () => inject(WebPlayerZapBurst).zap,
        },
    ];
}
