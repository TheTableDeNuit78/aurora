/**
 * `<server>/movie/<user>/<password>/<stream>`: a film, an episode, a replay
 * or a channel read on an Xtream account, a server under a path included —
 * the addresses `xtreamAccountOfStream` finds an account in
 * (`place-after-cut.service.ts`).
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
