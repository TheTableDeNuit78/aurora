import { Injectable, computed, inject, signal } from '@angular/core';
import { isTypingInInput } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { channelNameWithoutFrames } from '@iptvnator/shared/interfaces';
import type { PlayerChannelRecallHost } from '@iptvnator/ui/playback';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

/** How many channels each account keeps (the old Aurora's, `play.ts:629`). */
export const LIVE_CHANNEL_MEMORY_SIZE = 12;

/**
 * Idea 34 (CHOISIES.md:161-164): « les 12 dernières chaînes retenues ». The
 * channels tuned on each account while the app runs, read in the old
 * Aurora's `liveHistory` (`src/renderer/src/play.ts:615-648`) and adapted:
 * one list per account, as IPTVnator's Direct shows one at a time, kept
 * above Direct so it survives a visit to Films; and a channel tuned again
 * moves to the end instead of coming twice, so going back and forth between
 * two channels never pushes the others out.
 */
@Injectable({ providedIn: 'root' })
export class LiveChannelMemory {
    private readonly lists = signal<
        ReadonlyMap<string, readonly XtreamLiveChannelItem[]>
    >(new Map());

    /** The channels kept for `account`, the latest last. */
    channels(account: string): readonly XtreamLiveChannelItem[] {
        return this.lists().get(account) ?? [];
    }

    /** The channel tuned before the latest one, or null. */
    previous(account: string): XtreamLiveChannelItem | null {
        const list = this.channels(account);
        return list.length > 1 ? list[list.length - 2] : null;
    }

    /**
     * `versions`: every row of that channel. Another one of them picked is
     * still that channel: « previous » gave M6's old version back, not the
     * channel before M6 (DEFAUT-CHAINE-PRECEDENTE-MEME-CHAINE, 25 Dec 2026).
     */
    record(
        account: string,
        channel: XtreamLiveChannelItem,
        versions: readonly XtreamLiveChannelItem[] = [channel]
    ): void {
        const list = this.channels(account);
        if (list[list.length - 1]?.xtream_id === channel.xtream_id) return;
        const own = new Set(versions.map(({ xtream_id }) => xtream_id));
        own.add(channel.xtream_id);
        const next = new Map(this.lists());
        next.set(
            account,
            [...list.filter((kept) => !own.has(kept.xtream_id)), channel].slice(
                -LIVE_CHANNEL_MEMORY_SIZE
            )
        );
        this.lists.set(next);
    }

    /** The latest channel was only walked past: as if never tuned. */
    forgetLatest(account: string): void {
        const next = new Map(this.lists());
        next.set(account, this.channels(account).slice(0, -1));
        this.lists.set(next);
    }
}

/**
 * Direct's « previous channel » (idea 34): « la touche ⌫ ou un bouton du
 * lecteur bascule entre les deux dernières ». Provided under
 * `PLAYER_CHANNEL_RECALL` for its player's button, and read by its own ⌫
 * (`PlayerHost.tsx:2514-2516` in the old player). Going back tunes the
 * channel the way the remote's zap does; the memory then records it like any
 * other, so a second press comes back — and a tune that never happens (an
 * account full that says no) leaves the memory as it was.
 */
@Injectable()
export class XtreamLiveChannelRecall implements PlayerChannelRecallHost {
    private readonly memory = inject(LiveChannelMemory);
    private readonly store = inject(XtreamStore);
    private tune: ((channel: XtreamLiveChannelItem) => void) | null = null;
    /** The channel playing as he began to press ({@link zapping}). */
    private watched: number | undefined;
    private readonly account = computed(
        () => this.store.currentPlaylist()?.id ?? null
    );

    /** The channel a press goes back to on the account shown, or null. */
    readonly previous = computed(() => {
        const account = this.account();
        return account ? this.memory.previous(account) : null;
    });

    /** Written as the player writes a channel, without its frames (idea 7). */
    readonly previousName = computed(() => {
        const channel = this.previous();
        return channel
            ? channelNameWithoutFrames(channel.title ?? channel.name ?? '') ||
                  null
            : null;
    });

    readonly previousId = computed(() => this.previous()?.xtream_id ?? null);

    /** Direct's way to tune a channel. */
    tuneWith(tune: (channel: XtreamLiveChannelItem) => void): void {
        this.tune = tune;
    }

    /**
     * A channel Direct has just started. Its versions are one channel while
     * they share one line; with that setting off, each is its own.
     */
    record(channel: XtreamLiveChannelItem): void {
        const account = this.account();
        if (!account || !channel.xtream_id) return;
        const versions = this.store.liveLines().rowsOf(channel);
        this.memory.record(account, channel, versions);
    }

    /**
     * « Suivant » or « précédent », before it tunes. Pressed in a row
     * (`quick`), it leaves a channel nobody watched: ⌫ still goes back to the
     * one he was on at the first press.
     */
    zapping(quick: boolean): void {
        const account = this.account();
        if (!account) return;
        const list = this.memory.channels(account);
        const latest = list[list.length - 1]?.xtream_id;
        if (!quick) this.watched = latest;
        else if (latest !== this.watched) this.memory.forgetLatest(account);
    }

    readonly goBack = (): void => {
        const channel = this.previous();
        if (channel) this.tune?.(channel);
    };

    /**
     * ⌫ on Direct, outside a text field and with no modifier; not behind the
     * phone drawer, where the page is inert (as Ctrl+B), nor from a dialog or
     * a menu above the page (the overlay container). Whether it went back.
     */
    handleKey(event: KeyboardEvent, host: HTMLElement): boolean {
        if (
            event.key !== 'Backspace' ||
            event.ctrlKey ||
            event.altKey ||
            event.shiftKey ||
            event.metaKey ||
            event.defaultPrevented ||
            isTypingInInput(event) ||
            (event.target instanceof Element &&
                !!event.target.closest('[inert], .cdk-overlay-container')) ||
            !!host.closest('[inert]') ||
            !this.previous()
        ) {
            return false;
        }
        event.preventDefault();
        this.goBack();
        return true;
    }
}
