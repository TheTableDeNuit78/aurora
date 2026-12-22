import type { APIRequestContext } from '@playwright/test';

/**
 * How many times a test's own call to a server retries a connection reset.
 *
 * The mock servers and the backend are shared by every spec file, and
 * Playwright runs those files in parallel workers: under load, a call can
 * be met with ECONNRESET (`apiRequestContext.get: read ECONNRESET` on the
 * mock Xtream, 15 Dec 2026). That is a transport hiccup, not a failure of
 * the test under it. Playwright's own `maxRetries` retries ECONNRESET only,
 * after 250 then 500 ms — never an HTTP status, so a wrong answer still
 * fails at once. Three attempts, as `postWithRetry` makes.
 */
export const TRANSPORT_RESET_RETRIES = 2;

/** The wrappers' frames, dropped from a failed call's stack (see below). */
const WRAPPER_FRAME =
    /[\\/](?:transport-retries|refused-navigation|startup-wait)\.ts:\d+/;

/** The mock servers' `POST /reset`: idempotent, so safe to send again. */
function isReset(url: string): boolean {
    try {
        return new URL(url, 'http://localhost').pathname.endsWith('/reset');
    } catch {
        return false;
    }
}

/**
 * Playwright reports a failed call at the first frame outside its own
 * packages, which would be a wrapper's: drop these, so the report still
 * points at the line that made the call.
 */
export function rethrowFromCaller(error: unknown): never {
    if (error instanceof Error && error.stack) {
        error.stack = error.stack
            .split('\n')
            .filter((line) => !WRAPPER_FRAME.test(line))
            .join('\n');
    }
    throw error;
}

/**
 * Makes `request` retry a connection reset on what is safe to send again:
 * every GET and HEAD, and a POST to a mock server's `/reset`; any other
 * POST, PUT, PATCH or DELETE is sent once, as before. A call that passes
 * its own `maxRetries` keeps it. Returns the same object.
 */
export function retryTransportResets(
    request: APIRequestContext
): APIRequestContext {
    const get = request.get.bind(request);
    const head = request.head.bind(request);
    const post = request.post.bind(request);
    request.get = (url, options) =>
        get(url, { maxRetries: TRANSPORT_RESET_RETRIES, ...options }).catch(
            rethrowFromCaller
        );
    request.head = (url, options) =>
        head(url, { maxRetries: TRANSPORT_RESET_RETRIES, ...options }).catch(
            rethrowFromCaller
        );
    request.post = (url, options) =>
        (isReset(url)
            ? post(url, { maxRetries: TRANSPORT_RESET_RETRIES, ...options })
            : post(url, options)
        ).catch(rethrowFromCaller);
    return request;
}
