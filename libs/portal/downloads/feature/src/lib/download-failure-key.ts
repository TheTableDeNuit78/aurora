/**
 * The main process names its failures in English (`download-disk-space.ts`,
 * `download-disk-write.ts`, `download-not-a-film.ts`, `download-transfer-errors.ts`,
 * `download-recovery.ts`); the list says the
 * ones it knows in the app's language, any other as a plain failure — its own
 * words stay in the line's tooltip (idea 136).
 */
const FAILURE_KEYS: readonly (readonly [RegExp, string])[] = [
    // Node's own message too: the last step (moving the file) hands it over.
    [/^(DOWNLOAD_DISK_FULL|ENOSPC)\b/, 'DOWNLOADS.FAILURE.DISK_FULL'],
    [/^DOWNLOAD_DISK_WRITE_FAILED\b/, 'DOWNLOADS.FAILURE.DISK_WRITE'],
    [/^DOWNLOAD_TOO_LARGE_FOR_DISK\b/, 'DOWNLOADS.FAILURE.TOO_LARGE'],
    [
        /^(DOWNLOAD_NETWORK_INTERRUPTED\b|Transfer ended before the advertised size)/,
        'DOWNLOADS.FAILURE.CONNECTION_LOST',
    ],
    [
        /^Download interrupted by application restart/,
        'DOWNLOADS.FAILURE.APP_CLOSED',
    ],
    [/^DOWNLOAD_NOT_A_FILM\b/, 'DOWNLOADS.FAILURE.NOT_A_FILM'],
    [/^DOWNLOAD_ANOTHER_FILE\b/, 'DOWNLOADS.FAILURE.ANOTHER_FILE'],
    // axios's own message too: refused before the first byte.
    [
        /^(DOWNLOAD_REFUSED \(|Request failed with status code )(404|410)\b/,
        'DOWNLOADS.FAILURE.NOT_FOUND',
    ],
    [
        /^(DOWNLOAD_REFUSED\b|Request failed with status code )/,
        'DOWNLOADS.FAILURE.REFUSED',
    ],
    [/^DOWNLOAD_UNREACHABLE\b/, 'DOWNLOADS.FAILURE.UNREACHABLE'],
    // Not a failure: a queued row that says what it waits for.
    [/^DOWNLOAD_WAITS_FOR_PLACE\b/, 'DOWNLOADS.FAILURE.ACCOUNT_IN_USE'],
    [/^DOWNLOAD_WAITS_FOR_GAME\b/, 'DOWNLOADS.FAILURE.GAME_RUNNING'],
    [/^Archive download failed:/, 'DOWNLOADS.FAILURE.ARCHIVE'],
];

/** The same reasons, while the app tries again on its own (`download-retries.ts`). */
const AUTO_RETRY_KEYS: Readonly<Record<string, string>> = {
    'DOWNLOADS.FAILURE.CONNECTION_LOST': 'DOWNLOADS.AUTO_RETRY.CONNECTION_LOST',
    'DOWNLOADS.FAILURE.REFUSED': 'DOWNLOADS.AUTO_RETRY.REFUSED',
    'DOWNLOADS.FAILURE.UNREACHABLE': 'DOWNLOADS.AUTO_RETRY.UNREACHABLE',
};

export function downloadFailureKey(message: string): string {
    return (
        FAILURE_KEYS.find(([known]) => known.test(message))?.[1] ??
        'DOWNLOADS.FAILURE.UNKNOWN'
    );
}

export function autoRetryKey(message: string): string {
    const key = downloadFailureKey(message);
    return AUTO_RETRY_KEYS[key] ?? key;
}
