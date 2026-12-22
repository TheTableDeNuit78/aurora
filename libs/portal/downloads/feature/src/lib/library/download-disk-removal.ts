import type { DownloadItem } from '@iptvnator/services';
import type {
    ElectronDownloadFileDeletionResult,
    ElectronDownloadFileKeptReason,
} from '@iptvnator/shared/interfaces';
import type { TranslateService } from '@ngx-translate/core';
import { formatByteAmount } from '../throughput/throughput-format';

/**
 * « Retirer du disque » (C66 3 B, Hugo, 18 Nov 2026 at 12:55): what the
 * confirmation lists — each chosen file with its size, and the total it frees
 * — and the message that says what went and what stayed, and why.
 */

/** « 1,2 Go »: the number never parts from its unit. */
const NO_BREAK_SPACE = '\u00a0';

/** Every key written out, so the i18n usage check sees each of them. */
const KEPT_REASON_KEYS: Readonly<
    Record<ElectronDownloadFileKeptReason, string>
> = {
    'not-found': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_FOUND',
    'not-finished': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_FINISHED',
    busy: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.BUSY',
    'not-media': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_MEDIA',
    'shared-path': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SHARED_PATH',
    missing: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.MISSING',
    'not-a-file': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_A_FILE',
    'size-unknown': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SIZE_UNKNOWN',
    'size-changed': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SIZE_CHANGED',
    'in-use': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.IN_USE',
    timeout: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.TIMEOUT',
    failed: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.FAILED',
};

export interface DiskRemovalFile {
    readonly title: string;
    readonly size: string;
}

export interface DiskRemovalDialogData {
    readonly files: readonly DiskRemovalFile[];
    /** What the deletion frees, as the bar says it. */
    readonly total: string;
}

/** The bytes a finished file holds, as the Library counts them. */
export function diskRemovalBytes(item: DownloadItem): number {
    const bytes = item.bytesDownloaded;
    return typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0
        ? bytes
        : 0;
}

/** « 5,2 Go » in the app's language. */
export function diskSizeText(
    bytes: number,
    translate: TranslateService
): string {
    const amount = formatByteAmount(
        bytes,
        translate.currentLang || translate.defaultLang || 'fr'
    );
    return (
        amount.value +
        NO_BREAK_SPACE +
        translate.instant('DOWNLOADS.THROUGHPUT.UNIT.' + amount.unit)
    );
}

export function diskRemovalDialogData(
    items: readonly DownloadItem[],
    translate: TranslateService
): DiskRemovalDialogData {
    return {
        files: items.map((item) => ({
            title: item.title,
            size: diskSizeText(diskRemovalBytes(item), translate),
        })),
        total: diskSizeText(
            items.reduce((sum, item) => sum + diskRemovalBytes(item), 0),
            translate
        ),
    };
}

/**
 * « 2 fichiers effacés du disque (5,2 Go) · 1 fichier gardé : ouvert dans un
 * lecteur »; null when there is nothing to say.
 */
export function diskRemovalMessage(
    result: ElectronDownloadFileDeletionResult,
    translate: TranslateService
): string | null {
    const deleted = result.results.filter((entry) => entry.deleted).length;
    const reasons: ElectronDownloadFileKeptReason[] = [];
    let kept = 0;
    for (const entry of result.results) {
        if (entry.deleted) continue;
        kept++;
        if (!reasons.includes(entry.reason)) reasons.push(entry.reason);
    }
    const parts: string[] = [];
    if (deleted > 0)
        parts.push(
            translate.instant(
                deleted === 1
                    ? 'DOWNLOADS.LIBRARY.DISK_RESULT.DELETED_ONE'
                    : 'DOWNLOADS.LIBRARY.DISK_RESULT.DELETED_OTHER',
                {
                    count: deleted,
                    size: diskSizeText(result.freedBytes, translate),
                }
            )
        );
    if (kept > 0)
        parts.push(
            translate.instant(
                kept === 1
                    ? 'DOWNLOADS.LIBRARY.DISK_RESULT.KEPT_ONE'
                    : 'DOWNLOADS.LIBRARY.DISK_RESULT.KEPT_OTHER',
                {
                    count: kept,
                    reasons: reasons
                        .map((reason) =>
                            translate.instant(KEPT_REASON_KEYS[reason])
                        )
                        .join(', '),
                }
            )
        );
    return parts.length > 0 ? parts.join(' · ') : null;
}
