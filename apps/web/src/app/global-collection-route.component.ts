import {
    ChangeDetectionStrategy,
    Component,
    ComponentRef,
    EnvironmentInjector,
    OnDestroy,
    ViewContainerRef,
    effect,
    computed,
    inject,
    input,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { EmptyStateComponent } from '@iptvnator/playlist/shared/ui';
import { PortalDetailShellComponent } from '@iptvnator/ui/components';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    loadedCatalogSizes,
    UnifiedCollectionDetailDirective,
    UnifiedCollectionPageComponent,
} from '@iptvnator/portal/shared/ui';
import {
    provideWorkspaceSheetPrefetch,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    CollectionScope,
    PortalProvider,
    SeriesResumeTarget,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    CollectionDetailComponents,
    whenIdle,
} from './collection-detail-components';

type UnifiedPortalType = 'm3u' | 'xtream' | 'stalker';
type CollectionMode = 'favorites' | 'recent';

interface ComponentOutputRef {
    subscribe(callback: () => void): { unsubscribe(): void };
}

interface CollectionDetailInstance {
    closeRequested?: ComponentOutputRef;
}

const EMPTY_STATE_BY_MODE: Record<
    CollectionMode,
    { icon: string; titleKey: string; descriptionKey: string }
> = {
    favorites: {
        icon: 'favorite_border',
        titleKey: 'WORKSPACE.GLOBAL_FAVORITES.NO_PLAYLISTS_TITLE',
        descriptionKey: 'WORKSPACE.GLOBAL_FAVORITES.NO_PLAYLISTS_BODY',
    },
    recent: {
        icon: 'history_toggle_off',
        titleKey: 'WORKSPACE.GLOBAL_RECENT.NO_PLAYLISTS_TITLE',
        descriptionKey: 'WORKSPACE.GLOBAL_RECENT.NO_PLAYLISTS_BODY',
    },
};

function providerToPortalType(provider: PortalProvider): UnifiedPortalType {
    if (provider === 'playlists') return 'm3u';
    if (provider === 'xtreams') return 'xtream';
    return 'stalker';
}

@Component({
    selector: 'app-global-collection-detail-host',
    imports: [PortalDetailShellComponent],
    template: `
        @if (isLoading()) {
            <app-portal-detail-shell
                [isLoading]="true"
                [backAvailable]="false"
            />
        }
    `,
    styles: ':host { display: contents; }',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GlobalCollectionDetailHostComponent implements OnDestroy {
    readonly item = input<UnifiedCollectionItem | null>(null);
    readonly seriesResume = input<SeriesResumeTarget | null>(null);
    readonly closeRequested = output<void>();
    readonly isLoading = signal(false);

    private readonly viewContainer = inject(ViewContainerRef);
    private readonly environmentInjector = inject(EnvironmentInjector);
    private readonly components = inject(CollectionDetailComponents);
    private closeSubscription: { unsubscribe(): void } | null = null;
    private renderRequestId = 0;
    private detailRef: ComponentRef<unknown> | null = null;
    private detailKey: string | null = null;

    constructor() {
        effect(() => {
            const item = this.item();
            const seriesResume = this.seriesResume();

            untracked(() => {
                void this.renderDetail(item, seriesResume);
            });
        });
    }

    ngOnDestroy(): void {
        this.renderRequestId++;
        this.clearDetail();
    }

    private async renderDetail(
        item: UnifiedCollectionItem | null,
        seriesResume: SeriesResumeTarget | null
    ): Promise<void> {
        const key = item
            ? JSON.stringify([
                  item.sourceType,
                  item.playlistId,
                  item.uid,
                  item.contentType,
                  item.xtreamIdentity?.tmdbId,
                  item.xtreamIdentity?.releaseYear,
              ])
            : null;
        if (key && key === this.detailKey && this.detailRef) {
            this.detailRef.setInput('item', item);
            this.detailRef.setInput('seriesResume', seriesResume);
            return;
        }
        const requestId = ++this.renderRequestId;
        this.clearDetail();
        // Its code already here: the sheet is on the first image, no grey one.
        const ready = item && this.components.ready(item.sourceType);
        this.isLoading.set(
            !ready &&
                (item?.sourceType === 'xtream' ||
                    item?.sourceType === 'stalker')
        );

        if (!item) {
            return;
        }

        const componentType =
            ready ?? (await this.components.load(item.sourceType));
        if (requestId !== this.renderRequestId || !componentType) {
            return;
        }

        const componentRef = this.viewContainer.createComponent(componentType, {
            environmentInjector: this.environmentInjector,
        });
        this.detailRef = componentRef;
        this.detailKey = key;
        componentRef.setInput('item', item);
        // Both portal details accept the one-shot resume handoff (Xtream
        // series, Stalker embedded-VOD / lazy is_series shows).
        componentRef.setInput('seriesResume', seriesResume);
        this.subscribeToClose(componentRef.instance);
        this.isLoading.set(false);
    }

    private subscribeToClose(instance: unknown): void {
        const closeRequested = (instance as CollectionDetailInstance)
            .closeRequested;

        if (!closeRequested) {
            return;
        }

        this.closeSubscription = closeRequested.subscribe(() => {
            this.closeRequested.emit();
        });
    }

    private clearDetail(): void {
        this.closeSubscription?.unsubscribe();
        this.closeSubscription = null;
        this.detailRef = null;
        this.detailKey = null;
        this.viewContainer.clear();
    }
}

@Component({
    selector: 'app-global-collection-route',
    imports: [
        EmptyStateComponent,
        GlobalCollectionDetailHostComponent,
        RouterLink,
        TranslatePipe,
        UnifiedCollectionDetailDirective,
        UnifiedCollectionPageComponent,
    ],
    // M1, the phone's mock-up: Favoris and Historique share the top bar's
    // star, so their page switches from one to the other. Shown on a phone
    // held upright only (TOUCH_PHONE_MEDIA, touch-phone.ts): on the PC,
    // nothing changes.
    template: `
        @if (hasNoPlaylists()) {
            <app-empty-state
                type="no-data"
                [icon]="emptyState().icon"
                [titleKey]="emptyState().titleKey"
                [descriptionKey]="emptyState().descriptionKey"
                primaryActionLabelKey="HOME.PLAYLISTS.ADD_YOUR_FIRST"
                secondaryActionLabelKey="WORKSPACE.SHELL.GO_TO_DASHBOARD"
                (primaryActionClicked)="addPlaylist()"
                (secondaryActionClicked)="goToDashboard()"
            />
        } @else {
            @let favorites = mode() === 'favorites';
            <!-- Two views of the star's one screen: a switch replaces the
                 address, so the bar's « ‹ » leaves the screen instead of
                 going back to the other segment (T-ENTETE, 2nd step;
                 favoris.html and historique.html both lead to Accueil). -->
            @if (!sheetOpen()) {
                <nav
                    class="collection-switch"
                    [attr.aria-label]="
                        'WORKSPACE.SHELL.BAR.COLLECTION_SWITCH' | translate
                    "
                >
                    <a
                        class="collection-switch__segment"
                        routerLink="/workspace/global-favorites"
                        [replaceUrl]="true"
                        [class.is-active]="favorites"
                        [attr.aria-current]="favorites ? 'page' : null"
                        data-test-id="collection-switch-favorites"
                        >{{ 'WORKSPACE.SHELL.BAR.FAVORITES' | translate }}</a
                    >
                    <a
                        class="collection-switch__segment"
                        routerLink="/workspace/global-recent"
                        [replaceUrl]="true"
                        [class.is-active]="!favorites"
                        [attr.aria-current]="favorites ? null : 'page'"
                        data-test-id="collection-switch-recent"
                        >{{ 'WORKSPACE.SHELL.BAR.HISTORY' | translate }}</a
                    >
                </nav>
            }
            <app-unified-collection-page
                #page
                [mode]="mode()"
                [playlistId]="activePlaylistId() ?? undefined"
                [portalType]="activePortalType() ?? undefined"
                [defaultScope]="effectiveDefaultScope()"
                [catalogSizes]="catalogSizes()"
            >
                <ng-template
                    unifiedCollectionDetail
                    let-item
                    let-seriesResume="seriesResume"
                    let-close="close"
                >
                    @if (item.sourceType === 'xtream') {
                        <app-global-collection-detail-host
                            [item]="item"
                            [seriesResume]="seriesResume"
                        />
                    } @else if (item.sourceType === 'stalker') {
                        <app-global-collection-detail-host
                            [item]="item"
                            [seriesResume]="seriesResume"
                            (closeRequested)="close()"
                        />
                    }
                </ng-template>
            </app-unified-collection-page>
        }
    `,
    // On the phone only, the host becomes a column as tall as the page was
    // (the page's own 100%), so the page under the switch takes what is left
    // instead of running below the screen. The switch is the mock-ups'
    // `.segments` (`appareils.css:411-413`): framed on the surface, each
    // segment 7px 16px in 14px, the open one in the violet's veil and frame.
    styles: `
        .collection-switch {
            display: none;
            gap: 4px;
            margin: 8px 16px;
            padding: 4px;
            border: 1px solid #2a2a36;
            border-radius: 999px;
            background: #16161f;
        }

        .collection-switch__segment {
            flex: 1;
            padding: 7px 16px;
            border-radius: 999px;
            color: #a3a3b3;
            font-size: 14px;
            line-height: 1.35;
            text-align: center;
            white-space: nowrap;
            text-decoration: none;
        }

        .collection-switch__segment:focus-visible {
            outline: 2px solid
                var(--app-iris-focus-ring, var(--app-focus-ring, #7c5cff));
            outline-offset: 2px;
        }

        .collection-switch__segment.is-active {
            background: rgba(124, 92, 255, 0.2);
            color: #f1f1f5;
            font-weight: 650;
            box-shadow: inset 0 0 0 1px rgba(124, 92, 255, 0.55);
        }

        @media (hover: none) and (pointer: coarse) and (max-width: 699px) {
            :host {
                display: flex;
                flex-direction: column;
                height: 100%;
                min-height: 0;
            }

            .collection-switch {
                display: flex;
                flex: none;
            }

            /* 33px drawn, 48 under the finger (the mobile app, 3.31): 8 more
               above and below, in the 13 the switch keeps around them. */
            .collection-switch__segment {
                position: relative;
            }

            .collection-switch__segment::after {
                content: '';
                position: absolute;
                inset: -8px 0;
            }

            app-unified-collection-page {
                flex: 1 1 0;
                min-height: 0;
            }
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    // C145 d2: a saved film's or series' card asks its sheet ahead.
    providers: [provideWorkspaceSheetPrefetch()],
})
export class GlobalCollectionRouteComponent {
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly store = inject(Store);
    private readonly shellActions = inject(WORKSPACE_SHELL_ACTIONS);
    private readonly router = inject(Router);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly detailComponents = inject(CollectionDetailComponents);

    readonly mode = input<CollectionMode>('favorites');
    readonly defaultScope = input<CollectionScope | undefined>(undefined);

    private readonly page = viewChild<UnifiedCollectionPageComponent>('page');
    /**
     * A title's sheet stands in place of the list, or is about to. On a phone
     * it runs up to under the bar, whose rounds lie on its image: the switch,
     * left above it, showed behind them (the mobile app, 3.37).
     */
    readonly sheetOpen = computed(() => {
        const page = this.page();
        return !!page && (!!page.detailContext() || page.isDetailPending());
    });

    private readonly playlists = this.store.selectSignal(
        selectAllPlaylistsMeta
    );
    readonly hasNoPlaylists = computed(() => this.playlists().length === 0);

    readonly emptyState = computed(() => EMPTY_STATE_BY_MODE[this.mode()]);

    readonly activePlaylistId = computed(
        () => this.playlistContext.activePlaylist()?._id ?? null
    );
    readonly activePortalType = computed<UnifiedPortalType | null>(() => {
        const provider = this.playlistContext.activeProvider();
        return provider ? providerToPortalType(provider) : null;
    });
    readonly effectiveDefaultScope = computed<CollectionScope | undefined>(
        () =>
            this.activePlaylistId()
                ? 'playlist'
                : (this.defaultScope() ?? 'all')
    );
    /**
     * The active account's sizes already in memory, for the empty Favourites
     * (T14 a): an Xtream account whose session is loaded; null otherwise.
     */
    readonly catalogSizes = computed(() =>
        loadedCatalogSizes(
            this.xtreamStore,
            this.activePlaylistId() ?? undefined
        )
    );

    constructor() {
        // The list first, then its sheets' code: the first title opened then
        // waits for neither. Nothing for a source no account here has.
        effect((onCleanup) => {
            const page = this.page();
            if (!page || page.isLoading()) return;
            const accounts = this.playlists();
            const xtream = accounts.some((a) => a.serverUrl && !a.macAddress);
            const stalker = accounts.some((a) => a.macAddress);
            onCleanup(
                whenIdle(() => {
                    if (xtream) this.detailComponents.warm('xtream');
                    if (stalker) this.detailComponents.warm('stalker');
                })
            );
        });
    }

    addPlaylist(): void {
        this.shellActions.openAddPlaylistDialog();
    }

    goToDashboard(): void {
        void this.router.navigate(['/workspace', 'dashboard']);
    }
}
