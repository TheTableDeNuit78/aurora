import { DestroyRef, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import {
    WorkspaceCommandSelection,
    WorkspaceResolvedCommandItem,
    WorkspaceViewCommandService,
} from '@iptvnator/portal/shared/util';
import {
    WorkspaceCommandPaletteComponent,
    WorkspaceCommandPaletteData,
} from '../../workspace-command-palette/workspace-command-palette.component';
import { RecentCommandsService } from '../../recent-commands';
import { WorkspacePlayerCommandsContributor } from '../../workspace-player-commands';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import { buildSettingsPaletteCommands } from './helpers/workspace-settings-commands';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import {
    buildCommandPaletteItems,
    CommandBuilderContext,
} from './helpers/workspace-shell-command-builders';

@Injectable()
export class WorkspaceShellCommandPaletteService {
    private readonly dialog = inject(MatDialog);
    private readonly viewCommands = inject(WorkspaceViewCommandService);
    private readonly header = inject(WorkspaceShellHeaderService);
    private readonly recentCommands = inject(RecentCommandsService);
    private readonly destroyRef = inject(DestroyRef);
    // Never read: injecting it is what registers the « switch player »
    // commands (the contributor registers them in its constructor).
    private readonly playerCommands = inject(
        WorkspacePlayerCommandsContributor
    );
    private readonly settingsSearch = inject(SettingsSearchService);

    private commandPaletteRef: MatDialogRef<
        WorkspaceCommandPaletteComponent,
        WorkspaceCommandSelection | undefined
    > | null = null;

    buildPaletteCommands(
        ctx: CommandBuilderContext
    ): WorkspaceResolvedCommandItem[] {
        return buildCommandPaletteItems(
            ctx,
            this.viewCommands.commands(this.header.headerShortcut())
        );
    }

    openCommandPalette(ctx: CommandBuilderContext, initialQuery: string): void {
        if (this.commandPaletteRef) {
            this.commandPaletteRef.close();
            return;
        }

        this.openResolvedCommandPalette(ctx, initialQuery);
    }

    private openResolvedCommandPalette(
        ctx: CommandBuilderContext,
        initialQuery: string
    ): void {
        if (this.commandPaletteRef) {
            return;
        }

        const settings = buildSettingsPaletteCommands(
            this.settingsSearch,
            ctx.translate
        );
        const commands = [
            ...this.buildPaletteCommands(ctx),
            ...settings.commands,
        ];
        const recentIds = this.recentCommands
            .entries()
            .map((entry) => entry.id);
        const dialogRef = this.dialog.open<
            WorkspaceCommandPaletteComponent,
            WorkspaceCommandPaletteData,
            WorkspaceCommandSelection | undefined
        >(WorkspaceCommandPaletteComponent, {
            width: 'min(760px, 92vw)',
            maxWidth: '92vw',
            panelClass: 'workspace-command-palette-overlay',
            autoFocus: false,
            data: {
                commands,
                query: initialQuery,
                recentIds,
                searchSettings: settings.search,
            },
        });
        this.commandPaletteRef = dialogRef;

        dialogRef
            .afterClosed()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((selection) => {
                this.commandPaletteRef = null;
                if (!selection) {
                    return;
                }

                const command = commands.find(
                    (item) =>
                        item.id === selection.commandId &&
                        item.visible &&
                        item.enabled
                );
                if (!command) {
                    return;
                }

                command.run({ query: selection.query.trim() });
                this.recentCommands.record(command.id);
            });
    }
}
