import type {
    ElectronDownloadFileKeptReason,
    ElectronDownloadFoundFile,
    ElectronDownloadRelocationResult,
    ElectronDownloadUnmovedReason,
} from '@iptvnator/shared/interfaces';
import type { TranslateService } from '@ngx-translate/core';
import { diskSizeText, KEPT_REASON_KEYS } from './download-disk-removal';

/**
 * What « Déplacer vers… » and « Retrouver le fichier… » say once done (idea
 * 145), in the way of « Retirer du disque »: what moved, what stayed, why.
 */

/** Every key written out, so the i18n usage check sees each of them. */
const UNMOVED_REASON_KEYS: Readonly<
    Record<ElectronDownloadUnmovedReason, string>
> = {
    ...KEPT_REASON_KEYS,
    failed: 'DOWNLOADS.RELOCATE.REASON.FAILED',
    'same-folder': 'DOWNLOADS.RELOCATE.REASON.SAME_FOLDER',
    'no-room': 'DOWNLOADS.RELOCATE.REASON.NO_ROOM',
    'too-large': 'DOWNLOADS.RELOCATE.REASON.TOO_LARGE',
    stopped: 'DOWNLOADS.RELOCATE.REASON.STOPPED',
};

const NOT_FOUND_REASON_KEYS: Readonly<
    Record<ElectronDownloadFileKeptReason, string>
> = {
    ...KEPT_REASON_KEYS,
    'size-changed': 'DOWNLOADS.FIND_FILE.SIZE_CHANGED',
};

/** Something is still where it was, or still there in double. */
export function relocationLeftSomething(
    result: ElectronDownloadRelocationResult
): boolean {
    return result.outcome === 'done'
        ? result.results.some((entry) => !entry.moved || entry.leftover)
        : true;
}

/** « 2 fichiers déplacés dans E:\Films · 1 fichier resté à sa place : … » */
export function relocationMessage(
    result: ElectronDownloadRelocationResult,
    translate: TranslateService
): string | null {
    switch (result.outcome) {
        case 'canceled':
            return null;
        case 'busy':
            return translate.instant('DOWNLOADS.RELOCATE.BUSY');
        case 'folder-refused':
            return translate.instant('DOWNLOADS.RELOCATE.FOLDER_REFUSED');
        case 'unavailable':
            return translate.instant('DOWNLOADS.RELOCATE.UNAVAILABLE');
        case 'no-room':
            return translate.instant('DOWNLOADS.RELOCATE.NO_ROOM', {
                needed: diskSizeText(result.neededBytes, translate),
                free: diskSizeText(result.freeBytes, translate),
            });
    }
    let moved = 0;
    let unmoved = 0;
    let leftover = false;
    const reasons: string[] = [];
    for (const entry of result.results) {
        if (entry.moved) {
            moved++;
            leftover ||= entry.leftover === true;
            continue;
        }
        unmoved++;
        const reason = translate.instant(UNMOVED_REASON_KEYS[entry.reason]);
        if (!reasons.includes(reason)) reasons.push(reason);
    }
    const parts: string[] = [];
    if (moved > 0)
        parts.push(
            translate.instant(
                moved === 1
                    ? 'DOWNLOADS.RELOCATE.MOVED_ONE'
                    : 'DOWNLOADS.RELOCATE.MOVED_OTHER',
                { count: moved, folder: result.folder }
            )
        );
    if (leftover) parts.push(translate.instant('DOWNLOADS.RELOCATE.LEFTOVER'));
    if (unmoved > 0)
        parts.push(
            translate.instant(
                unmoved === 1
                    ? 'DOWNLOADS.RELOCATE.UNMOVED_ONE'
                    : 'DOWNLOADS.RELOCATE.UNMOVED_OTHER',
                { count: unmoved, reasons: reasons.join(', ') }
            )
        );
    return parts.length > 0 ? parts.join(' · ') : null;
}

export function foundFileMessage(
    result: ElectronDownloadFoundFile,
    translate: TranslateService
): string | null {
    switch (result.outcome) {
        case 'canceled':
            return null;
        case 'unavailable':
            return translate.instant('DOWNLOADS.FIND_FILE.UNAVAILABLE');
        case 'refused':
            return translate.instant('DOWNLOADS.FIND_FILE.REFUSED', {
                reason: translate.instant(NOT_FOUND_REASON_KEYS[result.reason]),
            });
        case 'found':
            return translate.instant(
                result.count === 1
                    ? 'DOWNLOADS.FIND_FILE.FOUND_ONE'
                    : 'DOWNLOADS.FIND_FILE.FOUND_OTHER',
                { count: result.count }
            );
    }
}
