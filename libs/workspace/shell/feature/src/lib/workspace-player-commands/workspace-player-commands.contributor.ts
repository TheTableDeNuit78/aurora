import { DestroyRef, Injectable, inject } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    WorkspaceCommandContribution,
    WorkspaceViewCommandService,
} from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';

type PlayerCommandRequirement = 'none' | 'managed-external';

interface PlayerCommandDefinition {
    id: string;
    player: VideoPlayer;
    icon: string;
    nameKey: string;
    keywords: readonly string[];
    requires: PlayerCommandRequirement;
    priority: number;
}

const PLAYER_COMMAND_DEFS: readonly PlayerCommandDefinition[] = [
    {
        id: 'switch-player-html5',
        player: VideoPlayer.Html5Player,
        icon: 'play_circle',
        nameKey: 'SETTINGS.PLAYER_HTML5',
        keywords: ['player', 'html5'],
        requires: 'none',
        priority: 91,
    },
    {
        id: 'switch-player-mpv',
        player: VideoPlayer.MPV,
        icon: 'play_circle_outline',
        nameKey: 'SETTINGS.PLAYER_MPV',
        keywords: ['player', 'mpv', 'external'],
        requires: 'managed-external',
        priority: 94,
    },
    {
        id: 'switch-player-vlc',
        player: VideoPlayer.VLC,
        icon: 'play_circle_outline',
        nameKey: 'SETTINGS.PLAYER_VLC',
        keywords: ['player', 'vlc', 'external'],
        requires: 'managed-external',
        priority: 95,
    },
];

@Injectable({ providedIn: 'root' })
export class WorkspacePlayerCommandsContributor {
    private readonly viewCommands = inject(WorkspaceViewCommandService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly runtime = inject(RuntimeCapabilitiesService);

    constructor() {
        const unregisters = PLAYER_COMMAND_DEFS.map((def) =>
            this.viewCommands.registerCommand(this.toContribution(def))
        );

        this.destroyRef.onDestroy(() => {
            for (const unregister of unregisters) {
                unregister();
            }
        });
    }

    private toContribution(
        def: PlayerCommandDefinition
    ): WorkspaceCommandContribution {
        return {
            id: def.id,
            group: 'global',
            icon: def.icon,
            labelKey: 'WORKSPACE.SHELL.COMMANDS.SWITCH_PLAYER_LABEL',
            labelParams: () => ({ name: this.translate.instant(def.nameKey) }),
            descriptionKey:
                'WORKSPACE.SHELL.COMMANDS.SWITCH_PLAYER_DESCRIPTION',
            descriptionParams: () => ({
                name: this.translate.instant(def.nameKey),
            }),
            keywords: () => [
                ...def.keywords,
                this.translate.instant(def.nameKey).toLowerCase(),
            ],
            priority: def.priority,
            visible: () => this.isVisible(def),
            enabled: () => this.settingsStore.player() !== def.player,
            run: () => this.activate(def),
        };
    }

    private isVisible(def: PlayerCommandDefinition): boolean {
        switch (def.requires) {
            case 'managed-external':
                return this.runtime.supportsManagedExternalPlayers;
            default:
                return true;
        }
    }

    private activate(def: PlayerCommandDefinition): void {
        void this.settingsStore.updateSettings({ player: def.player });

        const name = this.translate.instant(def.nameKey);
        this.snackBar.open(
            this.translate.instant(
                'WORKSPACE.SHELL.COMMANDS.SWITCH_PLAYER_FEEDBACK',
                { name }
            ),
            undefined,
            { duration: 2500 }
        );
    }
}
