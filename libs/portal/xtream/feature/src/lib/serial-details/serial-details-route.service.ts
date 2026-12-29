import { computed, inject, Injectable, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
    isProviderOnlyDetailState,
    OpenedSheetsService,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { SerialDetailsPlaybackService } from './serial-details-playback.service';

/**
 * Route side of the series page: its params, the provider-only flag of the
 * navigation that opened it, and the (re)load of the series the route
 * addresses.
 */
@Injectable()
export class SerialDetailsRouteService {
    private readonly route = inject(ActivatedRoute);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly playback = inject(SerialDetailsPlaybackService);
    private readonly openedSheets = inject(OpenedSheetsService);
    /** `playlistId:categoryId:serialId` of the last initialized view */
    private readonly lastInitKey = signal<string | null>(null);
    private lastSelectionResets = 0;

    /**
     * Reactive route params: the component is reused when navigating
     * between two series details (e.g. via the Similar rail).
     */
    readonly params = toSignal(this.route.params, {
        initialValue: this.route.snapshot.params,
    });
    readonly providerOnly = computed(() => {
        this.params();
        return isProviderOnlyDetailState(window.history.state);
    });

    /**
     * Initializes on first render and RE-initializes when the route params
     * change while the component is reused (Similar rail). Reads signals, so
     * the owning component runs it from an effect.
     */
    loadAddressedSeries(): void {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        const { categoryId, serialId } = this.params();
        const resets = this.xtreamStore.selectionResets();
        if (!playlistId || !serialId) {
            return;
        }

        const emptied = resets !== this.lastSelectionResets;
        this.lastSelectionResets = resets;
        const initKey = `${playlistId}:${categoryId}:${serialId}`;
        if (this.lastInitKey() === initKey) {
            // The account emptied under the sheet: its detail and the request
            // for it went too. The detail alone is asked again, the episode
            // playing goes on (DEFAUT-FICHE-CHARGE-SANS-FIN).
            if (emptied) {
                untracked(() => this.askSerialDetails(categoryId, serialId));
            }
            return;
        }
        this.lastInitKey.set(initKey);

        this.playback.resetForNewSeries();
        this.initializeSerialDetails(playlistId, categoryId, serialId);
    }

    private askSerialDetails(
        categoryId: string | number,
        serialId: string
    ): void {
        void this.xtreamStore.fetchSerialDetailsWithMetadata({
            serialId,
            categoryId: Number(categoryId),
        });
    }

    private initializeSerialDetails(
        playlistId: string,
        categoryId: string | number,
        serialId: string
    ): void {
        this.askSerialDetails(categoryId, serialId);
        const serialXtreamId = Number(serialId);
        this.xtreamStore.checkFavoriteStatus(
            serialXtreamId,
            playlistId,
            'series'
        );
        void this.playback.loadSeriesPlaybackPositions(
            playlistId,
            serialXtreamId
        );
        // Idée 22, C106 A: its « NOUVEAU » leaves once the sheet is open.
        this.openedSheets.markOpened(playlistId, 'series', serialId);
    }
}
