import { NgComponentOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    Injector,
    Type,
    effect,
    inject,
    input,
    signal,
    untracked,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { PortalDetailShellComponent } from '@iptvnator/ui/components';
import {
    SeriesResumeTarget,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    XtreamPlaylistData,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { PlaylistsService } from '@iptvnator/services';
import { Playlist, PlaylistMeta } from '@iptvnator/shared/interfaces';
import { firstValueFrom, of } from 'rxjs';
import { SerialDetailsComponent } from './serial-details/serial-details.component';
import { XTREAM_SERIES_RESUME_TARGET } from './serial-details/serial-details-resume-target.token';
import { VodDetailsRouteComponent } from './vod-details/vod-details-route.component';

interface XtreamCollectionStateSnapshot {
    playlistId: string | null;
    currentPlaylist: XtreamPlaylistData | null;
    selectedContentType: 'live' | 'vod' | 'series';
    selectedCategoryId: number | null;
    selectedItem: unknown;
    isLoadingDetails: boolean;
    detailsError: string | null;
    /** What the failure carried, for the sheet to say why (C487 C). */
    detailsErrorStatus: number | null;
    detailsErrorCode: string | null;
}

function canConnect<T extends PlaylistMeta>(
    playlist: T | null | undefined
): playlist is T {
    return !!(playlist?.serverUrl && playlist.username && playlist.password);
}

/**
 * A film or series of Favourites or Recent, shown here with its account's own
 * sheet. C152 c (Hugo, 27 Nov 2026 at 02:12): it no longer hands « ⋯ » an
 * « Open in <account> » row — that row led to this same sheet in its account.
 *
 * 5-HISTORIQUE-FAVORIS-FICHE-GRISE-F3: the sheet is built at once with the
 * account the app holds in memory. It waited for that account's row in the
 * database, grey 40 to 50 ms, even for a sheet its hover had made ready. The
 * row is still read: another connection there builds the sheet anew.
 */
@Component({
    selector: 'app-xtream-collection-detail',
    imports: [PortalDetailShellComponent, NgComponentOutlet],
    template: `
        @if (detailComponent() && detailInjector()) {
            <ng-container
                *ngComponentOutlet="
                    detailComponent();
                    injector: detailInjector() ?? undefined
                "
            />
        } @else {
            <app-portal-detail-shell
                [isLoading]="true"
                [backAvailable]="false"
            />
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    styles: [
        `
            :host {
                display: block;
                width: 100%;
                height: 100%;
                min-height: 0;
            }
        `,
    ],
})
export class XtreamCollectionDetailComponent {
    readonly item = input<UnifiedCollectionItem | null>(null);
    readonly seriesResume = input<SeriesResumeTarget | null>(null);

    private readonly parentInjector = inject(Injector);
    private readonly playlistsService = inject(PlaylistsService);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly accounts = inject(Store, {
        optional: true,
    })?.selectSignal(selectAllPlaylistsMeta);

    private readonly originalState = this.captureStoreState();
    readonly detailComponent = signal<Type<unknown> | null>(null);
    readonly detailInjector = signal<Injector | null>(null);

    private initRequestId = 0;
    /** The title on screen, and the connection its sheet was built with. */
    private shown: { title: string; connection: string } | null = null;

    constructor() {
        effect(() => {
            const item = this.item();
            untracked(() => {
                void this.prepareDetail(item);
            });
        });
    }

    ngOnDestroy(): void {
        this.initRequestId++;
        this.xtreamStore.cancelDetailsRequest();
        this.restoreStoreState();
    }

    private async prepareDetail(
        item: UnifiedCollectionItem | null
    ): Promise<void> {
        const requestId = ++this.initRequestId;

        const xtreamId = item && this.resolveXtreamId(item);
        if (!item || !xtreamId) {
            this.clearDetail();
            return;
        }

        const title = JSON.stringify([
            item.playlistId,
            item.contentType,
            xtreamId,
            item.xtreamIdentity?.tmdbId,
            item.xtreamIdentity?.releaseYear,
        ]);
        // Only for a title not on screen yet: its row may have named a newer
        // connection than the memory's, and a refreshed list must not undo it.
        if (this.shown?.title !== title) {
            const known = this.accounts?.().find(
                (account) => account._id === item.playlistId
            );
            if (canConnect(known)) {
                this.showDetail(item, xtreamId, title, known);
            }
        }

        const playlist = await this.loadPlaylist(item.playlistId);
        if (requestId !== this.initRequestId) {
            return;
        }
        // Nothing read: the sheet on screen keeps the account it has.
        if (!playlist && this.shown?.title === title) return;
        if (!canConnect(playlist)) {
            this.clearDetail();
            return;
        }
        this.showDetail(item, xtreamId, title, playlist);
    }

    private clearDetail(): void {
        this.shown = null;
        this.detailComponent.set(null);
        this.detailInjector.set(null);
    }

    private showDetail(
        item: UnifiedCollectionItem,
        xtreamId: string,
        title: string,
        playlist: PlaylistMeta
    ): void {
        const xtreamPlaylist = this.toXtreamPlaylist(playlist);
        const connection = JSON.stringify([
            xtreamPlaylist.serverUrl,
            xtreamPlaylist.username,
            xtreamPlaylist.password,
            xtreamPlaylist.userAgent ?? '',
            xtreamPlaylist.referrer ?? '',
            xtreamPlaylist.origin ?? '',
        ]);
        if (
            this.shown?.title === title &&
            this.shown.connection === connection
        ) {
            return;
        }
        this.shown = { title, connection };
        this.xtreamStore.setPlaylistId(xtreamPlaylist.id);
        this.xtreamStore.setCurrentPlaylist(xtreamPlaylist);
        this.xtreamStore.setSelectedContentType(
            item.contentType === 'movie' ? 'vod' : 'series'
        );
        this.xtreamStore.setSelectedCategory(
            this.toCategoryId(item.categoryId)
        );
        this.xtreamStore.setSelectedItem(null);
        this.xtreamStore.setIsLoadingDetails(false);
        this.xtreamStore.setDetailsError(null);

        this.detailComponent.set(
            item.contentType === 'movie'
                ? VodDetailsRouteComponent
                : SerialDetailsComponent
        );
        const routeParams =
            item.contentType === 'movie'
                ? {
                      categoryId: this.toPathSegment(item.categoryId),
                      vodId: xtreamId,
                  }
                : {
                      categoryId: this.toPathSegment(item.categoryId),
                      serialId: xtreamId,
                  };
        this.detailInjector.set(
            Injector.create({
                providers: [
                    {
                        provide: ActivatedRoute,
                        // The detail components read both snapshot.params and
                        // the params observable (via toSignal) — provide both.
                        useValue: {
                            snapshot: { params: routeParams },
                            params: of(routeParams),
                        },
                    },
                    {
                        provide: XTREAM_SERIES_RESUME_TARGET,
                        useValue: this.seriesResume,
                    },
                ],
                parent: this.parentInjector,
            })
        );
    }

    private captureStoreState(): XtreamCollectionStateSnapshot {
        return {
            playlistId: this.xtreamStore.playlistId(),
            currentPlaylist: this.xtreamStore.currentPlaylist(),
            selectedContentType: this.xtreamStore.selectedContentType(),
            selectedCategoryId: this.xtreamStore.selectedCategoryId(),
            selectedItem: this.xtreamStore.selectedItem(),
            isLoadingDetails: this.xtreamStore.isLoadingDetails(),
            detailsError: this.xtreamStore.detailsError(),
            detailsErrorStatus: this.xtreamStore.detailsErrorStatus(),
            detailsErrorCode: this.xtreamStore.detailsErrorCode(),
        };
    }

    private restoreStoreState(): void {
        this.xtreamStore.setPlaylistId(this.originalState.playlistId ?? '');
        this.xtreamStore.setCurrentPlaylist(this.originalState.currentPlaylist);
        this.xtreamStore.setSelectedContentType(
            this.originalState.selectedContentType
        );
        this.xtreamStore.setSelectedCategory(
            this.originalState.selectedCategoryId
        );
        this.xtreamStore.setSelectedItem(
            this.originalState.selectedItem as never
        );
        this.xtreamStore.setIsLoadingDetails(
            this.originalState.isLoadingDetails
        );
        this.xtreamStore.setDetailsError(this.originalState.detailsError, {
            status: this.originalState.detailsErrorStatus,
            code: this.originalState.detailsErrorCode,
        });
    }

    private async loadPlaylist(playlistId: string): Promise<Playlist | null> {
        try {
            return (
                (await firstValueFrom(
                    this.playlistsService.getPlaylistById(playlistId)
                )) ?? null
            );
        } catch {
            return null;
        }
    }

    private toXtreamPlaylist(playlist: PlaylistMeta): XtreamPlaylistData {
        return {
            id: playlist._id,
            name: playlist.title || '',
            title: playlist.title || '',
            serverUrl: playlist.serverUrl || '',
            username: playlist.username || '',
            password: playlist.password || '',
            type: 'xtream',
            userAgent: playlist.userAgent,
            referrer: playlist.referrer,
            origin: playlist.origin,
        };
    }

    private resolveXtreamId(item: UnifiedCollectionItem): string | null {
        const directId = Number(item.xtreamId);
        if (Number.isFinite(directId) && directId > 0) {
            return String(directId);
        }

        const uidSegments = item.uid.split('::');
        const fallbackId = Number(uidSegments[uidSegments.length - 1]);
        return Number.isFinite(fallbackId) && fallbackId > 0
            ? String(fallbackId)
            : null;
    }

    private toCategoryId(value: unknown): number | null {
        const categoryId = Number(String(value ?? '').trim());
        return Number.isFinite(categoryId) ? categoryId : null;
    }

    private toPathSegment(value: unknown): string {
        return String(value ?? '').trim();
    }
}
