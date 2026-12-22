import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { SourcesViewStateService } from '@iptvnator/playlist/shared/util';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    WorkspaceHeaderContextService,
} from '@iptvnator/portal/shared/util';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    WorkspaceModalCoverService,
    WorkspaceShellContextDrawerService,
} from '@iptvnator/workspace/shell/util';
import { WorkspaceShellCommandPaletteService } from './workspace-shell-command-palette.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';
import { WorkspaceShellFacade } from './workspace-shell.facade';

/**
 * Ctrl/Cmd+K (the command palette) while something modal covers the page.
 * Under the loading screen of a « Préparer » it opened over it and led away
 * from the loading (29 Nov 2026, seen in the app); the phone context drawer
 * already stopped it. Ctrl/Cmd+P opened the account switcher of « ⋯ », gone
 * for good with it (Hugo, 29 Nov 2026 at 20:42, C215 a): the key is left to
 * the page everywhere. Apart from `workspace-shell.facade.spec.ts`, which is
 * at its size limit: the facade is built here on bare stand-ins, as only its
 * keys run.
 */
describe('WorkspaceShellFacade — Ctrl/Cmd+K under what covers the page, and no Ctrl/Cmd+P', () => {
    let drawerOpen: boolean;
    let palette: jest.SpyInstance;

    const press = (key: string): KeyboardEvent => {
        const event = new KeyboardEvent('keydown', {
            key,
            ctrlKey: true,
            cancelable: true,
        });
        document.dispatchEvent(event);
        return event;
    };

    beforeEach(() => {
        drawerOpen = false;
        const bare = [
            WorkspaceShellCommandPaletteService,
            WorkspaceShellRouteStateService,
            WorkspaceShellSearchService,
            WorkspaceShellHeaderService,
            WorkspaceShellXtreamImportService,
            WorkspaceHeaderContextService,
            WorkspaceBackNavigationService,
            SourcesViewStateService,
            Router,
            SettingsStore,
            RuntimeCapabilitiesService,
            DownloadsService,
            PORTAL_EXTERNAL_PLAYBACK,
        ].map((token) => ({ provide: token, useValue: {} }));

        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellFacade,
                ...bare,
                {
                    provide: Store,
                    useValue: { selectSignal: () => signal([]) },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: of(null),
                        onDefaultLangChange: of(null),
                        onTranslationChange: of(null),
                    },
                },
                { provide: MatDialog, useValue: { openDialogs: [] } },
                // The cover reads the root drawer, as in the app.
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: { isOpen: () => drawerOpen },
                },
            ],
        });

        const facade = TestBed.inject(WorkspaceShellFacade);
        palette = jest
            .spyOn(facade, 'openCommandPalette')
            .mockImplementation(() => undefined);
    });

    it.each([
        [
            'the phone context drawer is open',
            () => {
                drawerOpen = true;
                return () => {
                    drawerOpen = false;
                };
            },
        ],
        [
            'the loading screen holds the page',
            () => TestBed.inject(WorkspaceModalCoverService).hold(),
        ],
    ])(
        'leaves Ctrl+K alone while %s, and opens the palette once it is gone',
        (_cover, cover: () => () => void) => {
            const uncover = cover();
            expect(press('k').defaultPrevented).toBe(false);
            expect(palette).not.toHaveBeenCalled();

            uncover();
            expect(press('k').defaultPrevented).toBe(true);
            expect(palette).toHaveBeenCalledTimes(1);
        }
    );

    it('leaves Ctrl+P to the page: no account switcher opens from it', () => {
        expect(press('p').defaultPrevented).toBe(false);
        expect(palette).not.toHaveBeenCalled();
    });
});
