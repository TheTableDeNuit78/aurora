import { app, globalShortcut, ipcMain, type WebContents } from 'electron';
import {
    MEDIA_KEY_PRESSED,
    MEDIA_KEYS_HOLD,
    type SystemMediaKey,
} from '@iptvnator/shared/interfaces';

/**
 * The keyboard's media keys for the embedded mpv player (idea 38, part B).
 *
 * The players drawn in the page get them through the page's media session;
 * the embedded mpv draws outside the page, so Chromium has no media playing
 * to route them to. While an mpv session is open (loading, playing or
 * paused), its page asks main to take the three keys from the system — as
 * the old player did (`media-keys.ts`) — and every press goes back to that
 * page. They are given back as soon as the session ends, the page reloads or
 * goes, or the app quits. A key another program already holds stays with it.
 */
export const SYSTEM_MEDIA_KEY_ACCELERATORS: Readonly<
    Record<SystemMediaKey, string>
> = {
    playpause: 'MediaPlayPause',
    nexttrack: 'MediaNextTrack',
    previoustrack: 'MediaPreviousTrack',
};

export interface MediaKeyRegistry {
    register(accelerator: string, callback: () => void): boolean;
    unregister(accelerator: string): void;
}

type Holder = Pick<
    WebContents,
    'send' | 'isDestroyed' | 'on' | 'removeListener'
>;

export class MediaKeysHold {
    private holder: Holder | null = null;
    private readonly taken: string[] = [];
    private readonly onGone = () => this.release();
    private readonly onNavigation = (
        details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>
    ) => {
        // A reload leaves the WebContents alive but drops the page that
        // held the keys: nothing would answer them any more.
        if (details.isMainFrame && !details.isSameDocument) {
            this.release();
        }
    };

    constructor(
        private readonly registry: MediaKeyRegistry = globalShortcut,
        private readonly warn: (message: string) => void = (message) =>
            console.warn(message)
    ) {}

    /** The accelerators taken from the system right now. */
    get held(): readonly string[] {
        return this.taken;
    }

    set(sender: Holder, held: boolean): void {
        if (!held) {
            if (this.holder === sender) {
                this.release();
            }
            return;
        }
        if (this.holder === sender) {
            return;
        }
        this.release();
        this.holder = sender;
        sender.on('destroyed', this.onGone);
        sender.on('render-process-gone', this.onGone);
        sender.on('did-start-navigation', this.onNavigation);
        for (const [key, accelerator] of Object.entries(
            SYSTEM_MEDIA_KEY_ACCELERATORS
        ) as [SystemMediaKey, string][]) {
            if (this.registry.register(accelerator, () => this.press(key))) {
                this.taken.push(accelerator);
            } else {
                this.warn(
                    `[media-keys] ${accelerator} stays with the program that holds it`
                );
            }
        }
    }

    release(): void {
        for (const accelerator of this.taken.splice(0)) {
            this.registry.unregister(accelerator);
        }
        const holder = this.holder;
        this.holder = null;
        if (holder && !holder.isDestroyed()) {
            holder.removeListener('destroyed', this.onGone);
            holder.removeListener('render-process-gone', this.onGone);
            holder.removeListener('did-start-navigation', this.onNavigation);
        }
    }

    private press(key: SystemMediaKey): void {
        const holder = this.holder;
        if (!holder || holder.isDestroyed()) {
            this.release();
            return;
        }
        holder.send(MEDIA_KEY_PRESSED, key);
    }
}

export function registerMediaKeysEvents(
    hold = new MediaKeysHold()
): MediaKeysHold {
    ipcMain.handle(MEDIA_KEYS_HOLD, (event, held: unknown) => {
        hold.set(event.sender, held === true);
    });
    app.on('will-quit', () => hold.release());
    return hold;
}
