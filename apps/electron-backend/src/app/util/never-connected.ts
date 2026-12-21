/**
 * The connection errors that can only come before any connection exists: the
 * server refused it, or no route or name led to it.
 *
 * 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24: « j'ai le meme
 * probleme sur pc quand je fais juste reprendre »): his provider refused
 * every connection that night (ECONNREFUSED, probed at 03:00 and 03:05), and
 * the player said « conteneur ». What `HOST_LEVEL_FAILURE_CODES` holds,
 * without its two timeouts (`ECONNABORTED`, `ETIMEDOUT`: a slow server that
 * accepted the connection gives them too).
 *
 * Shared by the stream probe and the sound relay's reach (one list, so the
 * player and the probe never disagree on what « unreachable » means).
 */
export const NEVER_CONNECTED: ReadonlySet<string> = new Set([
    'ECONNREFUSED',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ENOTFOUND',
    'EAI_AGAIN',
]);

/**
 * Whether `error` says the connection never existed. Node joins the failed
 * attempts of one host's addresses (IPv6 and IPv4) in an `AggregateError`
 * whose own code is only the first attempt's: every attempt must agree (one
 * address refused, the other timing out, is not a dead server).
 */
export function isNeverConnected(error: unknown): boolean {
    const attempts = (error as { errors?: unknown } | null)?.errors;
    if (Array.isArray(attempts) && attempts.length > 0) {
        return attempts.every((attempt) => isNeverConnected(attempt));
    }
    const code = (error as { code?: unknown } | null)?.code;
    return typeof code === 'string' && NEVER_CONNECTED.has(code);
}
