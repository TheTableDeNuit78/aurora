/**
 * One request and its whole body within `timeoutMs`, whatever the fetch does
 * with its signal: our own timer, held until the end, ends the wait. Rejects
 * with a `TimeoutError` once the time is up (3R-FIREBASE-ENVOI-BLOQUE: an
 * engine that sent nothing for an hour, without a single connection, while
 * « Envoyer maintenant » said the backup was still starting).
 */
export async function boundedExchange(
    send: typeof fetch,
    url: string,
    init: RequestInit,
    timeoutMs: number
): Promise<{ readonly status: number; readonly text: string }> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            const late = new Error('Firebase backup: timeout');
            late.name = 'TimeoutError';
            controller.abort(late);
            reject(late);
        }, timeoutMs);
    });
    const exchanged = (async () => {
        const response = await send(url, {
            ...init,
            signal: controller.signal,
        });
        return { status: response.status, text: await response.text() };
    })();
    // Lost to the timer, it may still fail later: nobody waits for it.
    exchanged.catch(() => undefined);
    try {
        return await Promise.race([exchanged, expired]);
    } finally {
        clearTimeout(timer);
    }
}
