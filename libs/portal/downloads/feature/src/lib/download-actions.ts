import type { DownloadItem } from '@iptvnator/services';
import type { ElectronDownloadMovePlacement } from '@iptvnator/shared/interfaces';

export type DownloadItemActionType =
    | 'cancel'
    | 'copy-url'
    | 'move'
    | 'pause'
    | 'play'
    | 'play-outside'
    | 'remove'
    | 'redownload'
    | 'resume'
    | 'retry'
    | 'reveal';

/** What is done with a file already on the disk. */
export type DownloadFileActionType = 'play' | 'play-outside' | 'reveal';

export type DownloadActionResult =
    'success' | 'file-missing' | 'failed' | 'ignored';

export interface DownloadItemAction {
    readonly type: DownloadItemActionType;
    readonly item: DownloadItem;
    /** 4-22: where a `move` puts it in the queue. */
    readonly placement?: ElectronDownloadMovePlacement;
}
