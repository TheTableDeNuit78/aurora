import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { WorkspaceViewCommandService } from '@iptvnator/portal/shared/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import { RecentCommandsService } from '../../recent-commands';
import { WorkspaceShellCommandPaletteService } from './workspace-shell-command-palette.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';

describe('WorkspaceShellCommandPaletteService', () => {
    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellCommandPaletteService,
                // The real command registry: what the palette lists.
                WorkspaceViewCommandService,
                // Building the service calls none of these.
                { provide: MatDialog, useValue: {} },
                { provide: WorkspaceShellHeaderService, useValue: {} },
                { provide: RecentCommandsService, useValue: {} },
                { provide: SettingsSearchService, useValue: {} },
            ],
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
    });

    // 3R-LECTEURS-HTML5-SEUL-F5: HTML5 is the only player left, so building
    // the palette registers no « switch player » command (HTML5, MPV, VLC).
    it('registers no switch-player command when it is built', () => {
        TestBed.inject(WorkspaceShellCommandPaletteService);

        const ids = TestBed.inject(WorkspaceViewCommandService)
            .commands(null)
            .map((command) => command.id);
        expect(ids.filter((id) => id.startsWith('switch-player'))).toEqual([]);
    });
});
