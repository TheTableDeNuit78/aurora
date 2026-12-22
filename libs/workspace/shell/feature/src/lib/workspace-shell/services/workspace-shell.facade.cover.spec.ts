import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { NEVER } from 'rxjs';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { WorkspaceHeaderContextService } from '@iptvnator/portal/shared/util';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    WorkspaceModalCoverService,
    WorkspaceShellContextDrawerService,
} from '@iptvnator/workspace/shell/util';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';
import { WorkspaceShellFacade } from './workspace-shell.facade';

/**
 * The facade's keys. Ctrl/Cmd+K opened the command palette, gone for good
 * (Hugo, 14 Dec 2026 at 13:28, C546 — 3R-PALETTE-CTRL-K-SUPPRIMER-F1): each
 * of its commands has its door in the app. Ctrl/Cmd+P opened the account
 * switcher of « ⋯ », gone with C215 a (Hugo, 29 Nov 2026 at 20:42). Both
 * keys are left to the page, whatever covers it (the phone context drawer,
 * the loading screen of a « Préparer »), and no dialog opens. Apart from
 * `workspace-shell.facade.spec.ts`: the facade is built here on bare
 * stand-ins, as only its keys run.
 */
describe('WorkspaceShellFacade — no key of its own: Ctrl/Cmd+K and Ctrl/Cmd+P go to the page', () => {
    let drawerOpen: boolean;
    let dialogOpen: jest.Mock;
    let facade: WorkspaceShellFacade;

    const press = (
        key: string,
        modifier: 'ctrlKey' | 'metaKey'
    ): KeyboardEvent => {
        const event = new KeyboardEvent('keydown', {
            key,
            [modifier]: true,
            cancelable: true,
        });
        document.dispatchEvent(event);
        return event;
    };

    beforeEach(() => {
        drawerOpen = false;
        dialogOpen = jest.fn();
        const bare = [
            WorkspaceShellRouteStateService,
            WorkspaceShellSearchService,
            WorkspaceShellHeaderService,
            WorkspaceShellXtreamImportService,
            WorkspaceHeaderContextService,
            WorkspaceBackNavigationService,
            Router,
            RuntimeCapabilitiesService,
            DownloadsService,
        ].map((token) => ({ provide: token, useValue: {} }));

        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellFacade,
                ...bare,
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: NEVER,
                        onDefaultLangChange: NEVER,
                        onTranslationChange: NEVER,
                    },
                },
                {
                    provide: MatDialog,
                    useValue: { openDialogs: [], open: dialogOpen },
                },
                // The cover reads the root drawer, as in the app.
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: { isOpen: () => drawerOpen },
                },
            ],
        });

        facade = TestBed.inject(WorkspaceShellFacade);
    });

    it.each([
        ['nothing covers the page', () => () => undefined],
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
        'leaves Ctrl/Cmd+K and Ctrl/Cmd+P to the page while %s',
        (_cover, cover: () => () => void) => {
            const uncover = cover();

            for (const modifier of ['ctrlKey', 'metaKey'] as const) {
                for (const key of ['k', 'K', 'p', 'P']) {
                    expect(press(key, modifier).defaultPrevented).toBe(false);
                }
            }
            uncover();

            expect(dialogOpen).not.toHaveBeenCalled();
        }
    );

    it('has no palette left to open', () => {
        expect(
            (facade as unknown as Record<string, unknown>)['openCommandPalette']
        ).toBeUndefined();
        expect(
            (facade as unknown as Record<string, unknown>)[
                'commandPaletteCommands'
            ]
        ).toBeUndefined();
    });
});
