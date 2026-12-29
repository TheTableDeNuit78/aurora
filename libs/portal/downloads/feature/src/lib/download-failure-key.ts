/**
 * The main process names its failures in English (`download-disk-write.ts`,
 * `download-transfer-errors.ts`, `download-recovery.ts`); the list says the
 * ones it knows in the app's language, any other as it came.
 */
const FAILURE_KEYS: readonly (readonly [RegExp, string])[] = [
    // Node's own message too: the last step (moving the file) hands it over.
    [/^(DOWNLOAD_DISK_FULL|ENOSPC)\b/, 'DOWNLOADS.FAILURE.DISK_FULL'],
    [/^DOWNLOAD_DISK_WRITE_FAILED\b/, 'DOWNLOADS.FAILURE.DISK_WRITE'],
    [
        /^(DOWNLOAD_NETWORK_INTERRUPTED\b|Transfer ended before the advertised size)/,
        'DOWNLOADS.FAILURE.CONNECTION_LOST',
    ],
    [
        /^Download interrupted by application restart/,
        'DOWNLOADS.FAILURE.APP_CLOSED',
    ],
];

export function downloadFailureKey(message: string): string | null {
    return FAILURE_KEYS.find(([known]) => known.test(message))?.[1] ?? null;
}
