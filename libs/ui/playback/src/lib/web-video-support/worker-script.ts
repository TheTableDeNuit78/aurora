/** Opt-out: localStorage['iptvnator.hlsInlineTransmux'] = '1' keeps hls.js's
 *  and mpegts.js's transmuxers on the UI thread. Added in October 2026; remove
 *  it two releases later if nobody needs it. */
const INLINE_TRANSMUX_KEY = 'iptvnator.hlsInlineTransmux';

/**
 * Where the worker `script` of `assets/` is, for a page that may start it; null
 * for any other, which keeps its work on the UI thread. The page is a deep
 * route here, so the URL is made absolute from `<base href>`. The packaged
 * desktop app is a `file:` page, and Electron lets it start a worker from its
 * own files.
 */
export function workerScript(
    script: string,
    doc: Pick<Document, 'baseURI'> | undefined = globalThis.document,
    protocol: string | undefined = globalThis.location?.protocol,
    storage: Pick<Storage, 'getItem'> | undefined = safeLocalStorage()
): URL | null {
    if (!doc || !protocol || !/^(?:https?|file):$/.test(protocol)) {
        return null;
    }
    if (storage?.getItem(INLINE_TRANSMUX_KEY) === '1') {
        return null;
    }
    return new URL(`assets/${script}`, doc.baseURI);
}

function safeLocalStorage(): Pick<Storage, 'getItem'> | undefined {
    try {
        return globalThis.localStorage;
    } catch {
        return undefined; // storage blocked: keep the default
    }
}
