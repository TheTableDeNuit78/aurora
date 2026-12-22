import { connect } from 'node:net';
import { isNeverConnected } from '../../util/never-connected';

/**
 * Whether the source's server lets a connection in, told by a bare TCP
 * connection that sends nothing: `never` (refused, no route, no such name),
 * `open` (it accepted), `unknown` (no answer in time, or another error).
 *
 * 3R-SAUT-BLOQUE-RELAIS-F4: under Windows the bundled ffmpeg does not see a
 * refused connection — it waits out its open timeout, 5.5 s each time, with or
 * without `-reconnect` (measured on 11 Dec 2026: « Error number -138 » after
 * 5 485 to 5 565 ms, where Node sees ECONNREFUSED in 0-2 ms). A jump of the
 * player to a provider that refuses cost three such starts (the page's two
 * retries) before a word: this answers in milliseconds instead.
 *
 * It takes no place on the account: nothing is sent, so the panel cannot
 * tell whose connection it is, and the socket is closed once it opens.
 */
export type RelayReach = 'never' | 'open' | 'unknown';

/** The bare connection's answer is waited for so long, never more. */
export const RELAY_REACH_TIMEOUT_MS = 2000;

/** What the check needs of a socket; `net.Socket` fits it. */
export interface ReachSocket {
    once(event: 'connect', listener: () => void): unknown;
    once(event: 'error', listener: (error: Error) => void): unknown;
    destroy(): unknown;
}

export interface ReachOptions {
    readonly timeoutMs?: number;
    /** The connection to open; `net.connect` by default (tests replace it). */
    readonly open?: (port: number, host: string) => ReachSocket;
    /**
     * The proxy ffmpeg goes through, read from `http_proxy` by default (its
     * http and tls protocols both read it). Through a proxy, a refusal of the
     * direct road says nothing of ffmpeg's: `unknown`, nothing opened.
     */
    readonly proxy?: string;
}

/** The host and port a request to `url` connects to; null if it has none. */
export function reachTarget(
    url: string
): { host: string; port: number } | null {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }
    const fallback =
        parsed.protocol === 'http:'
            ? 80
            : parsed.protocol === 'https:'
              ? 443
              : 0;
    const port = parsed.port ? Number(parsed.port) : fallback;
    // `new URL('http://[::1]/').hostname` keeps the brackets.
    const host = parsed.hostname.replace(/^\[(.*)\]$/, '$1');
    return host && port > 0 ? { host, port } : null;
}

export function reachSource(
    url: string,
    options: ReachOptions = {}
): Promise<RelayReach> {
    const target = reachTarget(url);
    if (!target) return Promise.resolve('unknown');
    // `process.env` reads any case under Windows, as ffmpeg's getenv does.
    const proxy =
        'proxy' in options ? options.proxy : process.env['http_proxy'];
    if (proxy) return Promise.resolve('unknown');
    const open =
        options.open ?? ((port: number, host: string) => connect(port, host));
    return new Promise((resolve) => {
        let socket: ReachSocket | null = null;
        let settled = false;
        const settle = (reach: RelayReach) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            socket?.destroy();
            resolve(reach);
        };
        const timer = setTimeout(
            () => settle('unknown'),
            options.timeoutMs ?? RELAY_REACH_TIMEOUT_MS
        );
        // Never keeps the main process alive at quit.
        timer.unref?.();
        try {
            socket = open(target.port, target.host);
        } catch {
            settle('unknown');
            return;
        }
        socket.once('connect', () => settle('open'));
        socket.once('error', (error) =>
            settle(isNeverConnected(error) ? 'never' : 'unknown')
        );
    });
}
