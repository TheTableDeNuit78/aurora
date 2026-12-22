/**
 * 3R-PC-XTREAM-5XX-DIT-CONNEXION-F5 (the 5th window, 11 Dec 2026): an Xtream
 * request whose provider ANSWERED, with an error status (a 503, a 404…),
 * rejected as a plain object, which Electron turns into `[object Object]`;
 * the renderer then fell back on « Failed to connect to Xtream server » — the
 * connection, which had worked. Its rejection now says this sentence where
 * Electron reads it, its `toString()`, with the status.
 *
 * The same contract as the host-unreachable message
 * (`host-unreachable.util.ts`): no `HTTP Error` (the sources' health,
 * `sourceHealthError`, would read it as `http` where it read `network`), no
 * timeout wording, none of the auth phrases, no address.
 *
 * An entry of its own (`@iptvnator/shared/interfaces/provider-http-error`),
 * never exported by the main entry nor by `host-unreachable`, which the
 * welcome reaches: the renderer reads it only in the failure toast's helper,
 * loaded with the first failure (`request-failure-toast.ts`) — not a byte at
 * the launch (the initial-bytes ratchet).
 */
export const PROVIDER_HTTP_ERROR_MESSAGE =
    'Provider answered this request with an error';

/** {@link PROVIDER_HTTP_ERROR_MESSAGE} with the status it answered. */
export function providerHttpErrorMessage(status: number): string {
    return `${PROVIDER_HTTP_ERROR_MESSAGE} (${status})`;
}

/** Whether a message is {@link PROVIDER_HTTP_ERROR_MESSAGE}, bare or wrapped. */
export function isProviderHttpErrorMessage(message: unknown): boolean {
    return (
        typeof message === 'string' &&
        message.includes(PROVIDER_HTTP_ERROR_MESSAGE)
    );
}
