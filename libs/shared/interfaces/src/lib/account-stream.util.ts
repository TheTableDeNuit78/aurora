/**
 * `<server>/movie/<user>/<password>/<stream>`: a film, an episode, a replay
 * or a channel read on an Xtream account, a server under a path included —
 * the addresses {@link xtreamAccountOfStream} finds an account in.
 */
const ACCOUNT_STREAM_PATH =
    /\/(?:movie|series|timeshift|live)\/+[^/]+\/+[^/]+\/+[^/]/;

/**
 * 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: whether a stream takes a place on
 * an account others may share (Hugo's parents, #2628). Cut by its provider,
 * it asks the account before it is read again. False: a file nobody else can
 * lose a place for, and what is no address.
 */
export function playsOnAccount(url: string | null | undefined): boolean {
    if (!url) return false;
    try {
        const { protocol, pathname } = new URL(url);
        return /^https?:$/.test(protocol) && ACCOUNT_STREAM_PATH.test(pathname);
    } catch {
        return false;
    }
}

/** A stream as what opens it reads it. */
export interface AccountStream {
    readonly streamUrl: string;
    readonly userAgent?: string;
}

/** The Xtream account a stream plays on. */
export interface StreamAccount {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string;
}

/** What comes before the user name and the password in an Xtream address. */
const STREAM_KINDS = new Set(['movie', 'series', 'timeshift', 'live']);

/**
 * The account a film's, an episode's or a replay's address plays on:
 * `<server>/movie/<user>/<password>/<stream>`, a server under a path
 * included. Read from the address rather than from the page, so that a copy
 * from another account, a replay of Direct and an M3U film of an Xtream
 * server are asked about too. `null`: another kind of address.
 */
export function xtreamAccountOfStream(
    stream: AccountStream
): StreamAccount | null {
    try {
        const { protocol, origin, pathname } = new URL(stream.streamUrl);
        if (!/^https?:$/.test(protocol)) return null;
        const segments = pathname.split('/').filter(Boolean);
        const kind = segments.findIndex((part) => STREAM_KINDS.has(part));
        if (kind < 0 || segments.length < kind + 4) return null;
        return {
            serverUrl: [origin, ...segments.slice(0, kind)].join('/'),
            username: decodeURIComponent(segments[kind + 1]),
            password: decodeURIComponent(segments[kind + 2]),
            userAgent: stream.userAgent,
        };
    } catch {
        return null;
    }
}

/** Whether two streams play on one Xtream account, whatever server has them. */
export function onSameAccount(one: string, other: string): boolean {
    const account = xtreamAccountOfStream({ streamUrl: one });
    const its = account && xtreamAccountOfStream({ streamUrl: other });
    return (
        !!its &&
        its.username === account.username &&
        its.password === account.password
    );
}
