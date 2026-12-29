import { computed, inject, type Provider } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { SeasonDownloadCoordinator } from '@iptvnator/portal/shared/data-access';
import { DownloadsService } from '@iptvnator/services';
import { PLAYER_COMING_FILM, PLAYER_DOWNLOAD } from '@iptvnator/ui/playback';
import { TranslateService } from '@ngx-translate/core';
import { comingFilmOf } from '../coming-film-rest';
import { playerDownloadOf } from '../sheet-player-download';
import { SerialDetailsDownloadAdapterService } from './serial-details-download-adapter.service';
import { SerialDetailsPlaybackService } from './serial-details-playback.service';
import { SerialDetailsRouteService } from './serial-details-route.service';

/** Said once the queue answered; one there already is said by the button. */
const SAID: Readonly<Record<string, string>> = {
    added: 'DOWNLOADS.MOVIE_QUEUED',
    failed: 'DOWNLOADS.EPISODE_DOWNLOAD_FAILED',
};

/** What the episodes' player knows of the disk: ideas 131 and 146. */
export const EPISODE_PLAYER_DISK: Provider[] = [
    {
        provide: PLAYER_COMING_FILM,
        useFactory: () =>
            comingFilmOf(inject(SerialDetailsPlaybackService).inlinePlayback),
    },
    {
        provide: PLAYER_DOWNLOAD,
        useFactory: () => {
            const playback = inject(SerialDetailsPlaybackService);
            const adapters = inject(SerialDetailsDownloadAdapterService);
            const queue = inject(SeasonDownloadCoordinator);
            const downloads = inject(DownloadsService);
            const page = inject(SerialDetailsRouteService);
            const snackBar = inject(MatSnackBar);
            const translate = inject(TranslateService);
            // The one that plays, never the one its season's list is on.
            const episode = computed(() => {
                const playing = playback.inlineEpisodeState();
                return (
                    (playing &&
                        adapters
                            .adapter()
                            ?.createCandidate(
                                playing.episode,
                                playing.seasonKey
                            )) ??
                    null
                );
            });
            const found = computed(() => {
                const wanted = episode();
                return wanted ? queue.resolveDownload(wanted.identity) : null;
            });
            const row = () => {
                const match = found();
                return match?.kind === 'match' ? match.download : undefined;
            };
            return playerDownloadOf({
                offered: () =>
                    !page.providerOnly() &&
                    downloads.hasLoadedDownloads() &&
                    !!found() &&
                    found()?.kind !== 'conflict',
                row,
                done: () =>
                    row()?.status === 'completed' &&
                    row()?.fileAvailability !== 'missing',
                asking: () => {
                    const wanted = episode();
                    return !!wanted && queue.isPending(wanted.identity);
                },
                download: async () => {
                    const wanted = episode();
                    if (!wanted) return;
                    const said = SAID[await queue.enqueueOne(wanted)];
                    if (said) {
                        snackBar.open(translate.instant(said), undefined, {
                            duration: 5000,
                        });
                    }
                },
            });
        },
    },
];
