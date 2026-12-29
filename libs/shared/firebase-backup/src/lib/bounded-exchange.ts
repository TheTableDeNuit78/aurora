/**
 * One request and its whole body within `timeoutMs`, whatever the fetch does
 * with its signal: our own timer, held until the end, ends the wait. Rejects
 * with a `TimeoutError` once the time is up (3R-FIREBASE-ENVOI-BLOQUE: an
 * engine that sent nothing for an hour, without a single connection, while
 * « Envoyer maintenant » said the backup was still starting). A body past
 * 1 MiB gets more time (`timeoutFor`). `raw`: the body of an answer that
 * worked is given as its bytes, not decoded (`readBytes`).
 */
export async function boundedExchange(
    send: typeof fetch,
    url: string,
    init: RequestInit,
    timeoutMs: number,
    raw = false
): Promise<{
    readonly status: number;
    readonly text: string;
    readonly bytes?: Uint8Array;
}> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const allowedMs = timeoutFor(timeoutMs, init.body);
    const expired = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            const late = new Error('Firebase backup: timeout');
            late.name = 'TimeoutError';
            controller.abort(late);
            reject(late);
        }, allowedMs);
    });
    const exchanged = (async () => {
        const response = await send(url, {
            ...init,
            signal: controller.signal,
        });
        const { status, ok } = response;
        if (raw && ok) {
            const bytes = new Uint8Array(await response.arrayBuffer());
            return { status, text: '', bytes };
        }
        return { status, text: await response.text() };
    })();
    // Lost to the timer, it may still fail later: nobody waits for it.
    exchanged.catch(() => undefined);
    try {
        return await Promise.race([exchanged, expired]);
    } finally {
        clearTimeout(timer);
    }
}

/** From this many bytes, a body gets more time. */
const SLOW_BODY_FROM_BYTES = 1024 * 1024;
/** 1 Mbit/s: the slowest upload a big body is still given the time of. */
const SLOW_BODY_BYTES_PER_SECOND = 125_000;

/**
 * 3R-FIREBASE-M3U-TROP-GROSSE-F4: the time of an exchange whose body is past
 * 1 MiB grows as if it were sent at 1 Mbit/s — a big M3U account (5.75 MB
 * for 50 000 channels, deflated) would else time out at every try, and stop
 * every send behind it. A send's batches stay under 256 KiB
 * (`BACKUP_MAX_BYTES`): only an item bigger than that, sent alone, gets it.
 * The client's bodies are JSON text; any other kind keeps `timeoutMs`.
 */
function timeoutFor(timeoutMs: number, body: RequestInit['body']): number {
    if (typeof body !== 'string') return timeoutMs;
    // A character is three bytes at most: a small body is not counted.
    if (body.length * 3 <= SLOW_BODY_FROM_BYTES) return timeoutMs;
    const extra = new TextEncoder().encode(body).length - SLOW_BODY_FROM_BYTES;
    return extra <= 0
        ? timeoutMs
        : timeoutMs + Math.ceil((extra * 1000) / SLOW_BODY_BYTES_PER_SECOND);
}
