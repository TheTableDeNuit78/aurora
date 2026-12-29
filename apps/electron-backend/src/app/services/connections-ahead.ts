import { session } from 'electron';

/**
 * Idea 172 (window 4, 23 Dec 2026): opens the connection the page wants ahead
 * of a film (`<link rel="preconnect">`, `ConnectionAhead`). Chromium leaves it
 * to its host, and Electron only says it was asked: without this, nothing
 * opens on the PC.
 *
 * The app's own page alone: what a trailer's frame hints at stays unopened,
 * as before. And only what a request with credentials can use (a `<video>`):
 * `session.preconnect` opens no other kind.
 */
export function openConnectionsAhead(): void {
    const { defaultSession } = session;
    defaultSession.on('preconnect', (_event, url, allowCredentials, frame) => {
        if (allowCredentials && frame && !frame.parent) {
            defaultSession.preconnect({ url });
        }
    });
}
