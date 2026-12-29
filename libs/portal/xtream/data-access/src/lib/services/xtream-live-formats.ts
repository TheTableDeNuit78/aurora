/**
 * DEFAUT-FAVORIS-CHAINE-SANS-SECOND-FORMAT: the stream formats an account said
 * it gives, kept on this device. Direct reads them off the open account; what
 * plays a channel without opening its account (Favoris, Historique) reads them
 * here at once, never asking the provider first.
 */
const KEY_PREFIX = 'xtream-live-formats:v1:';

/** The account's last answer; without formats in it, they are unknown again. */
export function rememberXtreamLiveFormats(
    playlistId: string,
    serverUrl: string,
    formats: readonly string[] | undefined
): void {
    try {
        const key = KEY_PREFIX + playlistId;
        if (formats?.length) {
            localStorage.setItem(key, JSON.stringify({ serverUrl, formats }));
        } else {
            localStorage.removeItem(key);
        }
    } catch {
        // Storage unavailable: a favorite keeps its one format, as before.
    }
}

/** Undefined until the account answered once, or once it changed server. */
export function rememberedXtreamLiveFormats(
    playlistId: string,
    serverUrl: string
): string[] | undefined {
    try {
        const kept = JSON.parse(
            localStorage.getItem(KEY_PREFIX + playlistId) ?? 'null'
        ) as { serverUrl?: string; formats?: string[] } | null;
        return kept?.serverUrl === serverUrl && Array.isArray(kept.formats)
            ? kept.formats
            : undefined;
    } catch {
        return undefined;
    }
}
