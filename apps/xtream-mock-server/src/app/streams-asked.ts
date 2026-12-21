import type { Express } from 'express';

/** The addresses kept: enough for a test, never a long run's. */
const MAX_ASKED = 1_000;

const asked: string[] = [];

/**
 * The stream addresses asked of this server since the last `/reset`, a
 * film's, an episode's or a channel's, oldest first: a test proves with them
 * that the app asks none on its own (3R-ENLEVER-NE-REPONDENT-PAS-F4) — its
 * main process asks too, which the page never sees.
 */
export function installStreamsAsked(app: Express): void {
    app.use((request, _response, next) => {
        if (/^\/(?:live|movie|series)\//u.test(request.path)) {
            asked.push(request.path);
            if (asked.length > MAX_ASKED) asked.shift();
        }
        next();
    });
    app.get('/streams-asked', (_request, response) => {
        response.json({ asked });
    });
}

/** `/reset` forgets them too, one account's or all. */
export function resetStreamsAsked(username?: string, password?: string): void {
    const kept =
        username === undefined || password === undefined
            ? []
            : asked.filter(
                  (path) => !path.includes(`/${username}/${password}/`)
              );
    asked.splice(0, asked.length, ...kept);
}
