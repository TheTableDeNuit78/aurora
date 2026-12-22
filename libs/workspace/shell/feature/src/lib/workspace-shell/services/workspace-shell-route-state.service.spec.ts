import { DestroyRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject } from 'rxjs';
import { selectPlaylistsLoadingFlag } from '@iptvnator/m3u-state';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { CatalogSheetService } from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { StartupBehavior } from '@iptvnator/shared/interfaces';
import { WorkspaceStartupPreferencesService } from '@iptvnator/workspace/shell/util';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

function setup(
    url: string,
    accounts: {
        playlists?: unknown[];
        loaded?: boolean;
        active?: { _id: string; serverUrl?: string } | null;
    } = {}
) {
    const events = new Subject<NavigationEnd>();
    const playlists = accounts.playlists ?? [{ _id: 'pl-1' }];
    const loaded = accounts.loaded ?? true;
    const startupBehavior = signal(StartupBehavior.FirstView);
    TestBed.configureTestingModule({
        providers: [
            WorkspaceShellRouteStateService,
            { provide: Router, useValue: { url, events } },
            {
                provide: Store,
                useValue: {
                    selectSignal: (selector: unknown) =>
                        selector === selectPlaylistsLoadingFlag
                            ? signal(loaded)
                            : signal(playlists),
                },
            },
            {
                provide: PlaylistContextFacade,
                useValue: { activePlaylist: signal(accounts.active ?? null) },
            },
            {
                provide: WorkspaceStartupPreferencesService,
                useValue: {
                    showDashboard: signal(true),
                    startupBehavior,
                    persistLastRestorablePath: jest.fn(),
                },
            },
            {
                provide: TranslateService,
                useValue: {
                    instant: (key: string) => key,
                    onLangChange: EMPTY,
                    onDefaultLangChange: EMPTY,
                    onTranslationChange: EMPTY,
                },
            },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { isElectron: true },
            },
        ],
    });
    const service = TestBed.inject(WorkspaceShellRouteStateService);
    const go = (next: string) => events.next(new NavigationEnd(1, next, next));
    return { service, go, startupBehavior };
}

describe('WorkspaceShellRouteStateService', () => {
    // 3B-BIENVENUE-MAQUETTE: « no account » once the accounts are loaded and
    // there is none; before the load, or with one, the bar stays as it was.
    it.each([
        { playlists: [{ _id: 'pl-1' }], loaded: true, none: false },
        { playlists: [], loaded: false, none: false },
        { playlists: [], loaded: true, none: true },
    ])(
        'knows there is no account only once loaded (%o)',
        ({ playlists, loaded, none }) => {
            const { service } = setup('/workspace/dashboard', {
                playlists,
                loaded,
            });
            expect(service.noAccount()).toBe(none);
        }
    );

    // C588 B: what the next start draws before the settings are read.
    it('follows « Restore the last view » at each save', () => {
        const { service, startupBehavior } = setup('/workspace/dashboard');
        expect(service.restoresLastView()).toBe(false);
        startupBehavior.set(StartupBehavior.RestoreLastView);
        expect(service.restoresLastView()).toBe(true);
    });

    // The old Aurora's sheet is the whole page: on an Xtream movie or series
    // sheet the categories hide, but their variant stays, so the shell keeps
    // the column mounted (and its scroll) for the way back to the grid.
    it('hides the categories on a movie sheet and keeps them mounted', () => {
        const { service, go } = setup('/workspace/xtreams/pl-1/vod/12');
        expect(service.contextPanel()).toBe('category');
        expect(service.showContextPanel()).toBe(true);
        expect(service.hasContextPanelContent()).toBe(true);

        go('/workspace/xtreams/pl-1/vod/12/345');
        expect(service.contextPanel()).toBe('category');
        expect(service.showContextPanel()).toBe(false);
        // No phone drawer toggle that would open a hidden column.
        expect(service.hasContextPanelContent()).toBe(false);

        go('/workspace/xtreams/pl-1/series/7/88');
        expect(service.contextPanel()).toBe('category');
        expect(service.showContextPanel()).toBe(false);

        go('/workspace/xtreams/pl-1/vod/12');
        expect(service.showContextPanel()).toBe(true);
        expect(service.hasContextPanelContent()).toBe(true);
    });

    // The revue of 23 Nov 2026: a Stalker sheet, drawn in its grid's place on
    // the same address, kept « Movie Categories » beside it.
    it('hides the categories while a Stalker sheet is open on its catalog', () => {
        const { service } = setup('/workspace/stalker/pl-1/vod/12');
        let close: () => void = () => undefined;
        TestBed.inject(CatalogSheetService).hold({
            onDestroy: (end: () => void) => {
                close = end;
                return () => undefined;
            },
        } as unknown as DestroyRef);

        expect(service.contextPanel()).toBe('category');
        expect(service.showContextPanel()).toBe(false);
        expect(service.hasContextPanelContent()).toBe(false);

        close();
        expect(service.showContextPanel()).toBe(true);
        expect(service.hasContextPanelContent()).toBe(true);
    });

    // 3R-NOUVEAUTES-BARRE-ONGLETS: « Nouveautés » keeps the open account's
    // Films / Séries / Direct, as Favoris and Historique do (the exe at 22:07
    // lost them there); a page the bar does not know still drops them.
    it('keeps the open account in the bar on « Nouveautés », as on Favoris', () => {
        const active = { _id: 'pl-1', serverUrl: 'http://panel.example' };
        const { service, go } = setup('/workspace/global-favorites', {
            active,
        });
        const account = { provider: 'xtreams', playlistId: 'pl-1' };
        expect(service.railContext()).toEqual(account);

        go('/workspace/new-titles');
        expect(service.currentRoute().kind).toBe('new-titles');
        expect(service.railContext()).toEqual(account);

        go('/workspace/somewhere-else');
        expect(service.railContext()).toBeNull();
    });

    it('leaves the other pages as they were', () => {
        const { service, go } = setup('/workspace/xtreams/pl-1/downloads/42');
        expect(service.contextPanel()).toBe('none');
        expect(service.showContextPanel()).toBe(false);

        // C225 a: an account's Downloads has no column, as the bar's.
        go('/workspace/xtreams/pl-1/downloads');
        expect(service.contextPanel()).toBe('none');
        expect(service.showContextPanel()).toBe(false);

        go('/workspace/stalker/pl-1/vod/12/345');
        expect(service.contextPanel()).toBe('category');
        expect(service.showContextPanel()).toBe(true);
    });
});
