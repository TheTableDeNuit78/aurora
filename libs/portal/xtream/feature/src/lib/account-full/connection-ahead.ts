/**
 * How long a connection opened ahead counts as there: a provider closes one
 * nothing was asked on (his after 60 s, measured on 23 Dec 2026), and so does
 * Chromium, after 60 s too. Opened again a little before.
 */
export const CONNECTION_AHEAD_FRESH_MS = 45_000;

/**
 * Idea 172 (window 4, 23 Dec 2026; Hugo chose it « après une mesure »): the
 * connection a film or an episode starts on, opened while its fiche is looked
 * at, so that the click no longer waits for it (20 ms on his provider, 39
 * when the address had not been looked up for a while).
 *
 * Only the connection: nothing is asked on it, the account is not named, and
 * his provider counts no place for it (two held open: 0 of 1, before, during
 * and after). A `<link rel="preconnect">`: a browser — his phone's — opens it
 * by itself; on the PC, Electron hands it to `openConnectionsAhead`.
 *
 * Not for a channel: its engine asks without credentials, on connections
 * Electron cannot open ahead.
 */
export class ConnectionAhead {
    private origin = '';
    private at = 0;
    private hint: HTMLLinkElement | null = null;

    constructor(private readonly page: Document) {}

    /** Opens it, unless the last one to this provider is still there. */
    open(serverUrl: string): void {
        const origin = httpOrigin(serverUrl);
        if (!origin) return;
        const now = Date.now();
        const age = now - this.at;
        // A clock set back must not keep an old connection alive.
        if (
            origin === this.origin &&
            age >= 0 &&
            age < CONNECTION_AHEAD_FRESH_MS
        ) {
            return;
        }
        this.origin = origin;
        this.at = now;
        // A new element each time: one already in the page asks nothing more.
        this.hint?.remove();
        this.hint = this.page.createElement('link');
        this.hint.rel = 'preconnect';
        this.hint.href = origin;
        this.page.head.append(this.hint);
    }
}

/** Where a provider answers, without the account an address may carry. */
function httpOrigin(serverUrl: string): string | null {
    try {
        const { origin, protocol } = new URL(serverUrl.trim());
        return protocol === 'http:' || protocol === 'https:' ? origin : null;
    } catch {
        return null;
    }
}
