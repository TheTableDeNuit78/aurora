import type { EpgImportProgress } from '@iptvnator/epg/data-access';
import { ELECTRON_BRIDGE_SECURITY_ERROR_CODES } from '@iptvnator/shared/interfaces';

/** The words Réglages ▸ EPG writes for a failed source: a translation key. */
export interface EpgImportErrorText {
    readonly key: string;
    readonly params?: Readonly<Record<string, string>>;
}

/** axios refuses the answer itself, before epg-source-stream.ts reads it. */
const HTTP_STATUS = /\b(?:status code|HTTP error! status:) (\d{3})\b/i;

/**
 * Why an EPG import failed, in the app's language. The main process and its
 * worker say it in English — « URL host could not be resolved »
 * (url-safety.ts), « Request failed with status code 404 » (axios), « EPG
 * fetch timed out after … » (epg-fetch-operation.ts), « Reading this local
 * file was not allowed… » (epg-local-source-authorizer.ts) — and the app
 * wrote it as it came, in an app that speaks French (seen in the exe on
 * 23 Nov 2026). A known cause gets its own words; any other, « Impossible de
 * charger l’EPG. » (`EPG.ERROR`), the message as it came staying in the
 * bubble.
 */
export function epgImportErrorText(
    item: Pick<EpgImportProgress, 'error' | 'errorCode'>
): EpgImportErrorText {
    if (
        item.errorCode ===
        ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked
    ) {
        return { key: 'EPG.IMPORT_ERROR_PRIVATE_NETWORK' };
    }
    if (
        item.errorCode ===
        ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate
    ) {
        return { key: 'EPG.IMPORT_ERROR_TLS' };
    }
    const message = item.error ?? '';
    if (
        /host could not be resolved|\bENOTFOUND\b|\bEAI_AGAIN\b/i.test(message)
    ) {
        return { key: 'EPG.IMPORT_ERROR_HOST' };
    }
    if (/private or local network/i.test(message)) {
        return { key: 'EPG.IMPORT_ERROR_PRIVATE_NETWORK' };
    }
    const status = HTTP_STATUS.exec(message)?.[1];
    if (status) {
        return { key: 'EPG.IMPORT_ERROR_HTTP', params: { status } };
    }
    if (/\btimed out\b/i.test(message)) {
        return { key: 'EPG.IMPORT_ERROR_TIMEOUT' };
    }
    // The user said no to reading a hand-typed local file: a retry asks again.
    if (/\blocal file was not allowed\b/i.test(message)) {
        return { key: 'EPG.IMPORT_ERROR_FILE_REFUSED' };
    }
    if (/\bEPG file not found\b/i.test(message)) {
        return { key: 'EPG.IMPORT_ERROR_FILE' };
    }
    return { key: 'EPG.ERROR' };
}
