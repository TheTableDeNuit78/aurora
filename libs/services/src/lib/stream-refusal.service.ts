import { Injectable, signal } from '@angular/core';
import { internetWorks, phoneApp } from '@iptvnator/shared/interfaces';

/**
 * Why the provider refused a title, once its account was asked: its plan is
 * over, it is closed, somebody else fills it, or the provider refuses this
 * very network.
 */
export type StreamRefusal = 'expired' | 'closed' | 'full' | 'network';

/** What played here on Wi-Fi: each account's last titles, never an address. */
const PLAYED_KEY = 'aurora:played-on-wifi';
/** At most this many per account, the oldest dropped: a zap adds one each. */
const MAX_PLAYED = 50;

type Played = Readonly<Record<string, readonly string[] | undefined>>;

/**
 * The mobile app, 4.29: what the player says of a refusal, and what tells a
 * dead title from a network the provider refuses. One refusal proves neither:
 * the network is blamed only on the phone, on one paid by the gigabyte that
 * reaches the Internet, where nothing of the account has played, and at the
 * second title refused there, once something of the account played on Wi-Fi.
 */
@Injectable({ providedIn: 'root' })
export class StreamRefusalService {
    private readonly told = signal<{
        readonly url: string;
        readonly reason: StreamRefusal;
    } | null>(null);
    /**
     * By account, the titles refused on a network paid by the gigabyte since
     * the app opened; `null` once one played there.
     */
    private readonly refusedThere = new Map<string, Set<string> | null>();

    /** Why the provider refused this address; `null`: nothing says it. */
    reasonOf(url: string | undefined): StreamRefusal | null {
        const told = this.told();
        return told && told.url === url ? told.reason : null;
    }

    tell(url: string, reason: StreamRefusal | null): void {
        if (reason) this.told.set({ url, reason });
        else this.told.update((told) => (told?.url === url ? null : told));
    }

    /** On the phone, a network paid by the gigabyte, the Internet behind it. */
    onCountedNetwork(): boolean {
        return phoneApp()?.network?.counted === true && internetWorks();
    }

    /** A title's picture came: nothing is refused any more. */
    played(account: string, title: string): void {
        this.told.set(null);
        const network = phoneApp()?.network;
        if (!network) return;
        if (network.counted) {
            this.refusedThere.set(account, null);
            return;
        }
        // Two dead titles, days apart, never add up to a network.
        if (this.refusedThere.get(account)) this.refusedThere.delete(account);
        try {
            const all = readPlayed();
            const others = (all[account] ?? []).filter((it) => it !== title);
            const kept = [...others, title].slice(-MAX_PLAYED);
            localStorage.setItem(
                PLAYED_KEY,
                JSON.stringify({ ...all, [account]: kept })
            );
        } catch {
            // Not kept: a refusal stays the title's own.
        }
    }

    /**
     * A title refused, its account in order and with a free place: is it this
     * network the provider refuses? A channel (`live:…`) never seen here
     * proves nothing: an event's is refused whenever its event is not on.
     */
    refusedByNetwork(account: string, title: string): boolean {
        if (!this.onCountedNetwork()) return false;
        const before = this.refusedThere.get(account);
        if (before === null) return false;
        const played = readPlayed()[account] ?? [];
        if (title.startsWith('live:') && !played.includes(title)) return false;
        const refused = new Set(before).add(title);
        this.refusedThere.set(account, refused);
        return played.length > 0 && refused.size > 1;
    }
}

function readPlayed(): Played {
    try {
        const kept: unknown = JSON.parse(
            localStorage.getItem(PLAYED_KEY) ?? '{}'
        );
        return typeof kept === 'object' && kept !== null
            ? (kept as Played)
            : {};
    } catch {
        return {};
    }
}
