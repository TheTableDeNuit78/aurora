import type { DownloadItem } from '@iptvnator/services';
import { buildDownloadManagerViewModel } from '../download-manager.viewmodel';
import { formatByteAmount } from '../throughput/throughput-format';
import { librarySpace } from './download-library-layout';

/** What the Bibliothèque has on the disk: its files and their size. */
export interface LibraryDiskSummary {
    readonly files: number;
    /** « 9,1 » in the reader's language. */
    readonly sizeValue: string;
    /** The unit's key, « Go » in French. */
    readonly sizeUnitKey: string;
}

/**
 * The Bibliothèque's own total (« 9,1 Go · 5 fichiers »), for a page that
 * points to it — the Search page's « Sur le disque » door (Idée 3): the
 * same finished files, counted and sized the same way, so the two never
 * disagree.
 */
export function libraryDiskSummary(
    downloads: readonly DownloadItem[],
    language: string
): LibraryDiskSummary {
    const { library } = buildDownloadManagerViewModel({
        downloads,
        playlists: [],
        filter: null,
    });
    const space = librarySpace(library);
    const size = formatByteAmount(space.total, language);
    return {
        files: space.files,
        sizeValue: size.value,
        sizeUnitKey: 'DOWNLOADS.THROUGHPUT.UNIT.' + size.unit,
    };
}
