import { computed, signal } from '@angular/core';
import {
    anySettingsGroupAvailable,
    getSettingsGroupAvailability,
    type SettingsGroup,
} from './controls-settings-groups';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
} from './player-controls.model';

const CONTROL_MENUS = ['volume', 'settings'] as const;

export type ControlsMenu = (typeof CONTROL_MENUS)[number];
export type ControlsMenuAvailability = Readonly<Record<ControlsMenu, boolean>>;

function getControlsMenuAvailability(
    showControls: boolean,
    capabilities: PlayerControlsCapabilities,
    state: PlayerControlsState,
    versions: number
): ControlsMenuAvailability {
    return {
        volume: showControls && capabilities.volume,
        settings:
            showControls &&
            anySettingsGroupAvailable(
                getSettingsGroupAvailability(capabilities, state, versions)
            ),
    };
}

/**
 * Tracks which menu/popover is currently open and exposes individual signals
 * the template binds to. Only one menu can be open at a time. The settings
 * panel is one menu: every track, quality, speed and aspect choice lives
 * inside it, and `settingsFocus` names the group it was opened for (a chip
 * click), so the panel can bring that group into view.
 */
export class ControlsMenuState {
    readonly volumeOpen = signal(false);
    readonly settingsOpen = signal(false);
    readonly settingsFocus = signal<SettingsGroup | null>(null);
    /**
     * The right-click menu (idea 34). Out of {@link closeAll}: it lies outside
     * the player, so the press on one of its rows is a press elsewhere, which
     * would take the row away before its click. It closes itself.
     */
    readonly contextOpen = signal(false);

    readonly anyOpen = computed(
        () => this.volumeOpen() || this.settingsOpen() || this.contextOpen()
    );

    toggle(menu: ControlsMenu): void {
        const target = this.signalFor(menu);
        const next = !target();
        this.closeAll();
        target.set(next);
    }

    open(menu: ControlsMenu): void {
        if (this.signalFor(menu)()) {
            return;
        }
        this.closeAll();
        this.signalFor(menu).set(true);
    }

    /** Opens the settings panel on one group (or wherever it was). */
    openSettings(group: SettingsGroup | null = null): void {
        this.open('settings');
        this.settingsFocus.set(group);
    }

    openContext(): void {
        this.closeAll();
        this.contextOpen.set(true);
    }

    close(menu: ControlsMenu): void {
        this.signalFor(menu).set(false);
        if (menu === 'settings') {
            this.settingsFocus.set(null);
        }
    }

    closeAll(): void {
        this.volumeOpen.set(false);
        this.settingsOpen.set(false);
        this.settingsFocus.set(null);
    }

    reconcile(availability: ControlsMenuAvailability): boolean {
        let changed = false;
        for (const menu of CONTROL_MENUS) {
            const open = this.signalFor(menu);
            if (open() && !availability[menu]) {
                this.close(menu);
                changed = true;
            }
        }
        return changed;
    }

    reconcileControllerAvailability(
        showControls: boolean,
        capabilities: PlayerControlsCapabilities,
        state: PlayerControlsState,
        versions = 0
    ): boolean {
        return this.reconcile(
            getControlsMenuAvailability(
                showControls,
                capabilities,
                state,
                versions
            )
        );
    }

    private signalFor(menu: ControlsMenu) {
        switch (menu) {
            case 'volume':
                return this.volumeOpen;
            case 'settings':
                return this.settingsOpen;
        }
    }
}
