import { takePhoneBack } from '@iptvnator/shared/interfaces';

/**
 * The full player's lock on Android's back (`MiniPlayerService.holdBack`).
 *
 * In a browser, back has already left the entry when the page hears of it:
 * the service puts the entry back (`at`). In the phone app, back is asked for
 * before the gesture (`takePhoneBack`), so the lock holds it whole (C417),
 * the full screen included, and the history never moves.
 */
export class MiniPlayerBackHold {
    private held: {
        client: object;
        url: string;
        blocked: () => void;
        lift: () => void;
    } | null = null;

    set(client: object, url: string, blocked: () => void): void {
        this.drop();
        this.held = { client, url, blocked, lift: takePhoneBack(blocked) };
    }

    drop(): void {
        this.held?.lift();
        this.held = null;
    }

    /** What to call instead of a back that landed there; null: not held. */
    at(client: object | null, url: string | undefined): (() => void) | null {
        const held = this.held;
        return held && held.client === client && held.url === url
            ? held.blocked
            : null;
    }
}
