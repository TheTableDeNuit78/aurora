import { phoneApp } from '@iptvnator/shared/interfaces';

const WORDS = 'PLAYBACK_DIAGNOSTICS.';

/**
 * 4.50: what the panel says of a browser, of its CORS, of an address to copy.
 * In the phone app there is none of them, and the address carries the
 * account's password: the app has its own sentence for each, under `APP`.
 */
const SAID_OTHERWISE: ReadonlySet<string> = new Set([
    'UNSUPPORTED_CONTAINER.DESCRIPTION',
    'UNSUPPORTED_CODEC.TITLE',
    'UNSUPPORTED_CODEC.DESCRIPTION',
    'MEDIA_DECODE_ERROR.TITLE',
    'MEDIA_DECODE_ERROR.DESCRIPTION',
    'NETWORK_ERROR.DESCRIPTION',
    'BROWSER_ACCESS_ERROR.TITLE',
    'BROWSER_ACCESS_ERROR.PWA_DESCRIPTION',
    'UNTRANSFERABLE_DESCRIPTION',
    'DRM_OR_ENCRYPTION.DESCRIPTION',
    'DRM_CONFIGURATION_UNAVAILABLE',
    'UNKNOWN_PLAYBACK_ERROR.TITLE',
    'UNKNOWN_PLAYBACK_ERROR.DESCRIPTION',
    'INLINE_FAILURE_TITLE',
    'REASON_RETRY_UNKNOWN_FAILURE',
    'CODEC_HINT',
    'ORIGIN_NATIVE',
]);

/** The sentence to show for this one: the app's own, where it has one. */
export function wordsFor(key: string): string {
    if (!phoneApp() || !key.startsWith(WORDS)) return key;
    const name = key.slice(WORDS.length);
    return SAID_OTHERWISE.has(name) ? `${WORDS}APP.${name}` : key;
}
