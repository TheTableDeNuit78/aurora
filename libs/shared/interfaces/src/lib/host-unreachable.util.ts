/**
 * 3R-BANDEAU-XTREAM-TECHNIQUE-F4 (the 4th window, 10 Dec 2026, seen in the
 * packaged app): the requests that fail BEFORE the main-process connectivity
 * guard opens — the very failures that open it — rejected as a plain object,
 * which Electron turns into `[object Object]`; a film card opened with the
 * provider down showed that toast next to the guard's own one. Their
 * rejection now says this sentence where Electron reads it, its
 * `toString()`: the portal let no connection in, by the guard's own evidence
 * (`classifyHostRequestFailure` → `host-level`), never a slow one.
 *
 * The same contract as the guard's message (`host-connectivity.util.ts`) —
 * no `HTTP Error`, no timeout wording, none of the auth phrases — and no
 * address at all, so it reads the same in `sourceHealthError` as the network
 * failure it replaces. Unlike the guard's, it does not say requests are being
 * skipped: nothing is paused yet.
 *
 * An entry of its own (`@iptvnator/shared/interfaces/host-unreachable`),
 * never exported by the main entry (`index.ts`): esbuild places a file by
 * what `main` can reach, so a module the main entry exports is on the
 * startup path as soon as any screen uses it. The renderer reads this one
 * only in the failure toast's helper, loaded with the first failure
 * (`apps/web/src/app/services/request-failure-toast.ts`): the initial-bytes
 * ratchet. Never import it from the startup path.
 */
export const HOST_UNREACHABLE_MESSAGE =
    'Portal did not let any connection in; its server is not answering';

/** Whether a message is {@link HOST_UNREACHABLE_MESSAGE}, bare or wrapped. */
export function isHostUnreachableMessage(message: unknown): boolean {
    return (
        typeof message === 'string' &&
        message.includes(HOST_UNREACHABLE_MESSAGE)
    );
}

/**
 * 3R-TEL-BANDEAU-STALKER-F4 (the 4th window, 10 Dec 2026): on the phone, a
 * portal request goes through the PC's proxy (`apps/web-backend`). It says a
 * portal let no connection in two ways, both English in a toast:
 *
 * - `normalizeProviderError`'s `Bad Gateway (<code>)`, which the phone threw
 *   as `HTTP Error 502: Bad Gateway (ECONNREFUSED)`. Refused, unreachable or
 *   not found only, as on the desktop (`stalker.events.ts`): a timeout
 *   (`ECONNABORTED`, `ETIMEDOUT`) may be a slow portal, and keeps its own
 *   wording;
 * - its URL policy's answer for a name it cannot resolve (its Internet down,
 *   or the domain gone), before any connection: `HTTP Error 400: <it>` on a
 *   request, and, on the registration of the address, Angular's « Http
 *   failure response for <the PC's address>/provider-targets: 400 Bad
 *   Request » carrying it as its body's `message`.
 *
 * The web backend's contract test (`provider-error.spec.ts`) ties both to
 * what the PC writes and to the connectivity guard's codes.
 */
const PROXY_HOST_UNREACHABLE_PATTERN =
    /\bBad Gateway \((?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)\)|Provider URL host could not be resolved/;

/**
 * Whether the PC's proxy said the portal let no connection in: a message, or
 * a failure carrying one — itself or as its body's (`error.message`).
 */
export function isProxyHostUnreachable(failure: unknown): boolean {
    const { message, error } =
        typeof failure === 'string'
            ? { message: failure, error: undefined }
            : ((failure ?? {}) as {
                  message?: unknown;
                  error?: { message?: unknown } | null;
              });
    return [message, error?.message].some(
        (text) =>
            typeof text === 'string' &&
            PROXY_HOST_UNREACHABLE_PATTERN.test(text)
    );
}

/**
 * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481, Hugo, 10 Dec 2026 at 14:14: « C »): a
 * list's address whose name does not resolve — the PC's own resolver
 * (`getaddrinfo ENOTFOUND`, its URL check's « URL host could not be
 * resolved »), or, on the phone, the PC's proxy (its body's `code`, its URL
 * policy's « Provider URL host could not be resolved »).
 */
const LIST_HOST_NOT_FOUND =
    /\b(?:ENOTFOUND|EAI_AGAIN)\b|URL host could not be resolved/;

/**
 * A list's provider that let no connection in or did not answer in time:
 * refused, unreachable, cut, or axios's own time-out (`timeout of 30000ms
 * exceeded`, code `ECONNABORTED`).
 */
const LIST_PROVIDER_SILENT =
    /\b(?:ETIMEDOUT|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ECONNRESET|ECONNABORTED)\b|\btimeout of \d+ms exceeded\b/;

/**
 * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481 C, Hugo, 10 Dec 2026 at 14:14; his go
 * at 14:55): the plain sentence of a list by address (M3U) that could not be
 * fetched, the same on the PC and the phone, in its toast as in the add
 * dialog and the welcome — never a raw network code in English (IPTVnator's
 * #1404 and #2041 showed it, for its #1400: « every connection failure looks
 * the same »; the words keep them apart). Its name not found →
 * `HOME.URL_UPLOAD.ERROR_HOST_NOT_FOUND`; its provider silent → the portals'
 * `PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE`; anything else → `null`, the
 * caller's own sentence. Read from the failure's text where each side carries
 * it: the PC's IPC error message, the phone's `HttpErrorResponse` body
 * (`code`, `message`).
 */
export function playlistFailureKey(failure: unknown): string | null {
    const body = (failure as { error?: unknown } | null)?.error as
        { code?: unknown; message?: unknown } | null | undefined;
    const texts = [
        typeof failure === 'string'
            ? failure
            : (failure as { message?: unknown } | null)?.message,
        body?.code,
        body?.message,
    ].filter((text): text is string => typeof text === 'string');
    if (texts.some((text) => LIST_HOST_NOT_FOUND.test(text)))
        return 'HOME.URL_UPLOAD.ERROR_HOST_NOT_FOUND';
    if (texts.some((text) => LIST_PROVIDER_SILENT.test(text)))
        return 'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE';
    return null;
}
