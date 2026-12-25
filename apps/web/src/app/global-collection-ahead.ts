import {
    computed,
    createEnvironmentInjector,
    EnvironmentInjector,
    inject,
    Injectable,
    signal,
    type Signal,
} from '@angular/core';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    type CollectionMode,
    createCollectionSources,
    UnifiedCollectionDataService,
} from '@iptvnator/portal/shared/data-access';
import type { PortalProvider } from '@iptvnator/portal/shared/util';

type UnifiedPortalType = 'm3u' | 'xtream' | 'stalker';

function providerToPortalType(provider: PortalProvider): UnifiedPortalType {
    if (provider === 'playlists') return 'm3u';
    if (provider === 'xtreams') return 'xtream';
    return 'stalker';
}

/** The account Favoris and Historique open on. In an injection context. */
export function injectCollectionAccount(): {
    readonly id: Signal<string | null>;
    readonly portalType: Signal<UnifiedPortalType | null>;
} {
    const context = inject(PlaylistContextFacade);
    return {
        id: computed(() => context.activePlaylist()?._id ?? null),
        portalType: computed(() => {
            const provider = context.activeProvider();
            return provider ? providerToPortalType(provider) : null;
        }),
    };
}

/**
 * Favoris and Historique read before they open, when the pointer reaches their
 * tab (`BAR_PAGE_AHEAD`; 5-FAVORIS-HISTORIQUE-DES-LE-SURVOL-F3): their first
 * visit, and the one after each film watched or star clicked, opened on a grey
 * page. Asked as the page itself will ask, by the same service, which keeps
 * the rows for it.
 */
@Injectable({ providedIn: 'root' })
export class GlobalCollectionAhead {
    private readonly injector = inject(EnvironmentInjector);
    private readonly account = injectCollectionAccount();
    private readonly playlists = inject(PlaylistContextFacade).playlists;
    private readonly sources: Record<CollectionMode, Signal<string | null>> = {
        favorites: createCollectionSources(signal('favorites')),
        recent: createCollectionSources(signal('recent')),
    };

    async ask(mode: CollectionMode): Promise<void> {
        const playlistId = this.account.id() ?? undefined;
        const listed = this.playlists().filter(
            ({ _id }) => !playlistId || _id === playlistId
        );
        // An M3U list is a whole file to read, too much for a pointer that
        // only passes; an Xtream account's rows are a few lines of the base.
        if (!listed.every(({ serverUrl }) => serverUrl)) return;
        const injector = createEnvironmentInjector(
            [UnifiedCollectionDataService],
            this.injector
        );
        try {
            await injector.get(UnifiedCollectionDataService).readAhead({
                mode,
                scope: playlistId ? 'playlist' : 'all',
                playlistId,
                portalType: this.account.portalType() ?? undefined,
                sources: this.sources[mode](),
            });
        } finally {
            injector.destroy();
        }
    }
}
