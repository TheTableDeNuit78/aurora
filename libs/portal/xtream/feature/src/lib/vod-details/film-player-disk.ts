import { inject, type Provider } from '@angular/core';
import { PLAYER_COMING_FILM, PLAYER_DOWNLOAD } from '@iptvnator/ui/playback';
import { comingFilmOf } from '../coming-film-rest';
import { playerDownloadOf } from '../sheet-player-download';
import { VodDetailsDownloadsService } from './vod-details-downloads.service';
import { VodDetailsPlaybackService } from './vod-details-playback.service';
import { VodDetailsSelectionService } from './vod-details-selection.service';

/** What the film's player knows of the disk: ideas 131 and 146. */
export const FILM_PLAYER_DISK: Provider[] = [
    {
        provide: PLAYER_COMING_FILM,
        useFactory: () =>
            comingFilmOf(inject(VodDetailsPlaybackService).inlinePlayback),
    },
    {
        provide: PLAYER_DOWNLOAD,
        useFactory: () => {
            const downloads = inject(VodDetailsDownloadsService);
            const selection = inject(VodDetailsSelectionService);
            return playerDownloadOf({
                offered: () =>
                    !selection.providerOnly() && !!selection.playableVodItem(),
                row: downloads.activeDownload,
                done: downloads.isDownloaded,
                asking: downloads.isAdding,
                download: () => downloads.start(selection.playableVodItem()),
            });
        },
    },
];
