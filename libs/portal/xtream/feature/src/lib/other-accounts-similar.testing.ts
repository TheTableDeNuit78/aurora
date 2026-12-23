import type { Provider } from '@angular/core';
import { provideMockStore } from '@ngrx/store/testing';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';

/** An Xtream account as the store lists it. */
export const xtreamAccount = (id: string): PlaylistMeta =>
    ({
        _id: id,
        title: id,
        serverUrl: 'http://provider.example',
        username: 'user',
        password: 'pass',
    }) as PlaylistMeta;

/** The Xtream accounts the app lists, for `trackOtherAccountsSimilar`. */
export function provideXtreamAccounts(...ids: string[]): Provider[] {
    return provideMockStore({
        selectors: [
            { selector: selectAllPlaylistsMeta, value: ids.map(xtreamAccount) },
        ],
    });
}
