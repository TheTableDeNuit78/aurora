import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    linkedSignal,
    signal,
    untracked,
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
export const ZAP_BURST_MS = 350;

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
    /** The finger now sliding started right after the channel before. */
    private slidQuick = false;

    /** What the controls are given; null as without a list. */
    readonly zap: PlayerChannelZapHost | null = this.host && {
        zapChannel: (direction) => this.press(this.host, direction),
        canZap: () => this.host?.canZap?.() ?? false,
        zapTarget: (direction) => this.host?.zapTarget?.(direction) ?? null,
        zapAims: (aims) => this.aim(aims),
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

    /**
     * 4.25: a finger comes back to its side before it slides again, so two
     * slides in a row lift further apart than two presses. The second one is
     * counted from where it starts, and the channel walked past is not opened
     * while it slides.
     */
    private aim(aims: boolean): void {
        this.slidQuick = aims && this.isQuick();
        clearTimeout(this.stopped);
        if (!aims) this.openSoon();
    }

    private press(
        host: PlayerChannelZapHost | null,
        direction: PlayerChannelZapDirection
    ): boolean {
        const quick = this.slidQuick || this.isQuick();
        this.slidQuick = false;
        const zapped = host?.zapChannel(direction, quick) ?? false;
        if (zapped) {
            this.pressedAt = Date.now();
            if (quick) this.walks.set(true);
        }
        this.openSoon();
        return zapped;
    }

    /** Right after another one, or on a channel not opened yet. */
    private isQuick(): boolean {
        return (
            untracked(this.walks) || Date.now() - this.pressedAt < ZAP_BURST_MS
        );
    }

    /** The channel he stops on, if it is still to be opened. */
    private openSoon(): void {
        clearTimeout(this.stopped);
        if (!untracked(this.walks)) return;
        this.stopped = setTimeout(() => this.walks.set(false), ZAP_BURST_MS);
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
