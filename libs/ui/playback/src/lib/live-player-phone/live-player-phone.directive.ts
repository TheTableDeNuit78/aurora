import {
    DestroyRef,
    Directive,
    Signal,
    computed,
    effect,
    inject,
    input,
    output,
    untracked,
} from '@angular/core';
import { InlinePlayerLock } from '../portal-inline-player/inline-player-lock';
import { InlinePlayerMiniLink } from '../portal-inline-player/inline-player-mini-link';
import { InlinePlayerPhone } from '../portal-inline-player/inline-player-phone';

/**
 * A phone, for the player (the fiches' two queries): what the directive's
 * `active` reads, for a host that lays its page out before the player is
 * drawn (Direct keeps its tiles under the big player: the same ones under
 * the mini). Followed until the caller is destroyed; an injection context.
 */
export function playerPhoneMedia(): Signal<boolean> {
    const phone = new InlinePlayerPhone();
    inject(DestroyRef).onDestroy(() => phone.dispose());
    return phone.active.asReadonly();
}

/**
 * 3R-TEL-LECTEUR-DIRECT-F5 and 3R-TEL-MINI-DIRECT-F5 — Direct's player on a
 * phone. Set on the element that holds Direct's `app-web-player-view` (its
 * `.video-player`), with `app-live-player-phone-chrome` inside it.
 *
 * On a phone (the fiches' two queries, `inline-player-phone.ts`), a channel
 * plays on the whole black screen as `lecteur.html`'s « Direct » view
 * (l. 699-738: ‹, the channel's name, the controls' DIRECT); its ‹ or
 * Android's back makes it the mini (`mini-lecteur.html`, its « Direct »
 * state), over the channels, as the fiches' player does (`MiniPlayerService`,
 * the same `<video>` going on). `player-shell--phone` is the fiches' own mark:
 * the controls' phone dock (`player-controls-phone.scss`) and the shell
 * (`styles.scss`) read it. On the PC, or while Direct's guide docks the
 * player (`off`), nothing: no class, no service.
 */
@Directive({
    selector: '[appLivePlayerPhone]',
    exportAs: 'livePlayerPhone',
    host: {
        '[class.live-player-phone]': 'active()',
        '[class.player-shell--phone]': 'active()',
        '[class.live-player-phone--mini]': 'mini()',
        '[class.player-shell--locked]': 'lock.locked()',
        '[class.live-player-phone--diagnostic]':
            'active() && !mini() && phone.chrome().diagnostic',
        '[style.left.px]': 'miniLink.box()?.x',
        '[style.top.px]': 'miniLink.box()?.y',
        '[style.width.px]': 'miniLink.box()?.width',
        '[style.height.px]': 'miniLink.height()',
        '[attr.data-testid]': "mini() ? 'mini-player' : null",
    },
})
export class LivePlayerPhoneDirective {
    /** The stream playing; another one tapped under the mini plays big. */
    readonly stream = input('', { alias: 'appLivePlayerPhone' });
    /** The channel's name, on top of the big player. */
    readonly title = input('', { alias: 'livePlayerTitle' });
    /** Direct's guide docks the player in its strip: never full screen. */
    readonly off = input(false, { alias: 'livePlayerPhoneOff' });
    /**
     * ‹ where no mini can take it, and the mini's ✕ (`MiniPlayerClient.close`):
     * the host stops its channel, as its own back does.
     */
    readonly closed = output<void>({ alias: 'livePlayerClosed' });

    readonly phone = new InlinePlayerPhone();
    /** Full screen on a phone: a stream, and not docked by the guide. */
    readonly active = computed(
        () => this.phone.active() && !!this.stream() && !this.off()
    );
    readonly miniLink = new InlinePlayerMiniLink(
        () => this.active(),
        () => this.stream(),
        () => this.closed.emit()
    );
    /** This channel is the small one, over the app. */
    readonly mini = this.miniLink.mini;
    /**
     * 3R-TEL-LECTEUR-DIRECT-CADENAS-F5 — the fiches' screen lock
     * (3R-TEL-LECTEUR-VERROU, `inline-player-lock.ts`), in the corner of the
     * big player (lecteur.html:711, the « Direct » view's first button). It
     * falls in the mini, on close and on the error card; the channel plays on.
     */
    readonly lock = new InlinePlayerLock(() => this.active() && !this.mini());

    constructor() {
        // The top row fades with the controls, steps aside for ⓘ's panel and
        // takes its own place above the error card, as the fiches' does; the
        // lock follows the same error card.
        effect((onCleanup) => {
            if (this.active()) {
                const stopPhone = this.phone.watch(this.miniLink.element);
                const stopLock = this.lock.watch(this.miniLink.element);
                onCleanup(() => {
                    stopPhone();
                    stopLock();
                });
            }
        });
        effect(() => {
            if (!this.lock.available()) {
                this.lock.release();
            }
        });
        // Locked, Android's back only shows the round, as the fiches'
        // (3R-TEL-CADENAS-BOUTONS-F5, `MiniPlayerService.holdBack`).
        effect(() => {
            const locked = this.lock.locked();
            untracked(() =>
                this.miniLink.holdBack(locked ? () => this.lock.touch() : null)
            );
        });
        inject(DestroyRef).onDestroy(() => {
            this.phone.dispose();
            this.lock.dispose();
        });
    }

    /** The phone's ‹: small rather than stopped. */
    back(): void {
        if (!this.miniLink.shrink()) {
            this.closed.emit();
        }
    }

    /** The round touched: unlocked, the controls shown. */
    unlock(): void {
        this.lock.unlock(this.miniLink.element);
    }
}
