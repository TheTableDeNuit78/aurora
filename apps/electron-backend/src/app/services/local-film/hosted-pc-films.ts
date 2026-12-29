import { getDatabase } from '../../database/connection';
import { downloadDirectoryAuthorizer } from '../../events/database/download-directory-authorizer';
import {
    resumeDownloadRequest,
    retryDownloadRequest,
    startDownloadRequest,
} from '../../events/database/download-requests';
import { pauseDownload } from '../../events/database/download-runtime';
import { forgetStartupResume } from '../../events/database/download-startup-resume';
import type { PcFilms } from '../audio-relay/hosted-audio-relay';
import { playlists, sharedXtreamAccounts } from '../hosted-mirror-accounts';
import { localFilms } from './local-film.server';
import {
    doPcDownload,
    listPcDownloads,
    type PcDownloadActions,
} from './pc-downloads';
import { listPcFilms, pcFilmPath } from './pc-films';

/** Idea 143: what this PC's own buttons do (`downloads.events.ts`). */
const actions: PcDownloadActions = {
    start: (order) => startDownloadRequest(order, downloadDirectoryAuthorizer),
    pause: (id) => {
        forgetStartupResume(id);
        return pauseDownload(id);
    },
    resume: (id, folder) => {
        forgetStartupResume(id);
        return resumeDownloadRequest(id, folder, downloadDirectoryAuthorizer);
    },
    retry: (id, folder) => {
        forgetStartupResume(id);
        return retryDownloadRequest(id, folder, downloadDirectoryAuthorizer);
    },
    folder: () => downloadDirectoryAuthorizer.getPreferredDirectory(),
};

/**
 * Idea 137: this PC's downloads for its phone, read when it asks. The film is
 * served on this PC alone; the phone's server reads it there and passes it on.
 */
export const hostedPcFilms: PcFilms = {
    list: async () =>
        listPcFilms(await getDatabase(), await sharedXtreamAccounts()),
    open: async (id) => {
        const path = await pcFilmPath(await getDatabase(), id);
        return path ? localFilms.open(path) : null;
    },
    downloads: async () =>
        listPcDownloads(await getDatabase(), await sharedXtreamAccounts()),
    download: async (asked) =>
        doPcDownload(
            asked,
            await getDatabase(),
            await sharedXtreamAccounts(),
            await playlists(),
            actions
        ),
};
