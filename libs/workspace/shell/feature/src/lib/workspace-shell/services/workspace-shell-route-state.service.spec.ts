import { DestroyRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject } from 'rxjs';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { CatalogSheetService } from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { WorkspaceStartupPreferencesService } from '@iptvnator/workspace/shell/util';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

function setup(url: string) {
    const events = new Subject<NavigationEnd>();
    TestBed.configureTestingModule({
        providers: [
            WorkspaceShellRouteStateService,
            { provide: Router, useValue: { url, events } },
            {
                provide: Store,
                useValue: { selectSignal: () => signal([{ _id: 'pl-1' }]) },
            },
            {
                provide: PlaylistContextFacade,
                useValue: { activePlaylist: signal(null) },
            },
            {
                provide: WorkspaceStartupPreferencesService,
                useValue: {
                    showDashboard: signal(true),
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
    return { service, go };
}

describe('WorkspaceShellRouteStateService', () => {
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
        const { service, go } = setup('/workspace/stalker/pl-1/vod/12');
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

        // Only the catalog's own column: the other pages keep theirs.
        go('/workspace/sources');
        expect(service.contextPanel()).toBe('sources');
        expect(service.showContextPanel()).toBe(true);
        go('/workspace/stalker/pl-1/vod/12');

        close();
        expect(service.showContextPanel()).toBe(true);
        expect(service.hasContextPanelContent()).toBe(true);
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
