import { Signal, computed } from '@angular/core';
import { speedLabel } from './controls-format.utils';
import type { ControlsMenuState } from './controls-menu-state';
import { drawnPictureFormat } from './picture-format';
import {
    anySettingsGroupAvailable,
    getSettingsGroupAvailability,
    type SettingsGroup,
} from './controls-settings-groups';
import type {
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerTrack,
} from './player-controls.model';
import type {
    PlayerLiveVersion,
    PlayerLiveVersionsHost,
} from './player-live-versions';

const NO_VERSIONS: readonly PlayerLiveVersion[] = [];

export interface ControlsSettingsDeps {
    state: Signal<PlayerControlsState>;
    capabilities: Signal<PlayerControlsCapabilities>;
    showControls: Signal<boolean>;
    menus: ControlsMenuState;
    commands: () => PlayerControlsCommands;
    reveal: (options?: { scheduleHide?: boolean }) => void;
    /** The format of the settings for what plays (idea 4). */
    startFormat?: Signal<string>;
    /** A live channel's other versions (idea 44), when its host gives them. */
    liveVersions?: PlayerLiveVersionsHost | null;
}

/**
 * State behind the `tune` button, its chips and the settings panel: which
 * groups exist, what is on or modified (shown in violet), and the
 * open/close/toggle transitions. The panel itself only renders.
 */
export class ControlsSettings {
    /** The subtitles last turned off here: turned on again, the same ones. */
    private lastSubtitles: PlayerTrack | null = null;

    constructor(private readonly deps: ControlsSettingsDeps) {}

    readonly versions = computed(
        () => this.deps.liveVersions?.playerVersions() ?? NO_VERSIONS
    );

    readonly groups = computed(() =>
        getSettingsGroupAvailability(
            this.deps.capabilities(),
            this.deps.state(),
            this.versions().length
        )
    );

    readonly available = computed(
        () =>
            this.deps.showControls() && anySettingsGroupAvailable(this.groups())
    );

    readonly isOpen = computed(
        () => this.available() && this.deps.menus.settingsOpen()
    );

    readonly focusGroup = computed(() => this.deps.menus.settingsFocus());

    readonly subtitlesOn = computed(
        () => this.groups().subtitles && this.deps.state().subtitlesEnabled
    );

    /** The selected subtitle track's label, for the chip; null while off. */
    readonly subtitleLabel = computed(() => {
        if (!this.subtitlesOn()) {
            return null;
        }
        return (
            this.deps.state().subtitleTracks.find((track) => track.selected)
                ?.label ?? null
        );
    });

    /** A track other than the first (the engine's default) is selected. */
    readonly audioModified = computed(() => {
        if (!this.groups().audio) {
            return false;
        }
        const tracks = this.deps.state().audioTracks;
        const selected = tracks.findIndex((track) => track.selected);
        return selected > 0;
    });

    readonly qualityModified = computed(
        () => this.groups().quality && !this.deps.state().qualityAutoEnabled
    );

    readonly speedModified = computed(
        () => this.groups().speed && this.deps.state().playbackSpeed !== 1
    );

    readonly speedLabel = computed(() =>
        speedLabel(this.deps.state().playbackSpeed)
    );

    /** The format the title starts in: the settings', else the first one. */
    readonly defaultAspect = computed(() => {
        const presets = this.deps.state().aspectPresets;
        return (
            drawnPictureFormat(this.deps.startFormat?.(), presets) ??
            presets[0]?.value ??
            'no'
        );
    });

    readonly aspectModified = computed(
        () =>
            this.groups().aspect &&
            this.deps.state().aspectRatio !== this.defaultAspect()
    );

    /** The dot of the folded `tune`: subtitles on, or anything changed. */
    readonly hasDot = computed(
        () =>
            this.subtitlesOn() ||
            this.audioModified() ||
            this.speedModified() ||
            this.aspectModified() ||
            this.qualityModified()
    );

    open(group: SettingsGroup | null = null): void {
        if (!this.available()) {
            return;
        }
        this.deps.reveal({ scheduleHide: false });
        this.deps.menus.openSettings(group);
        this.listTracks();
    }

    /** C416 A: the film's languages, read once, when the choices open. */
    listTracks(): void {
        this.deps.commands().listFilmTracks?.();
    }

    toggle(): void {
        if (!this.available()) {
            return;
        }
        this.deps.reveal();
        this.deps.menus.toggle('settings');
        if (this.deps.menus.settingsOpen()) this.listTracks();
    }

    chooseVersion(id: number): void {
        this.deps.reveal({ scheduleHide: false });
        this.deps.liveVersions?.playVersion(id);
    }

    close(): void {
        this.deps.menus.close('settings');
        this.deps.reveal();
    }

    /**
     * Secondary action of the subtitle chip (right-click, long-press):
     * flip subtitles without opening the panel. With no embedded track to
     * turn on, the panel opens instead so the file loader is reachable.
     */
    onSubtitleChipContextMenu(event: Event): void {
        event.preventDefault();
        this.toggleSubtitles();
    }

    toggleSubtitles(): void {
        if (!this.groups().subtitles) {
            return;
        }
        const state = this.deps.state();
        const tracks = state.subtitleTracks;
        if (state.subtitlesEnabled) {
            this.lastSubtitles = tracks.find((track) => track.selected) ?? null;
            this.deps.reveal();
            this.deps.commands().setSubtitleTrack(-1);
            return;
        }
        // Its name too: another film gives the same number to another one.
        const last = this.lastSubtitles;
        const track =
            tracks.find(
                ({ id, label }) => id === last?.id && label === last.label
            ) ?? tracks[0];
        if (!track) {
            this.open('subtitles');
            return;
        }
        this.deps.reveal();
        this.deps.commands().setSubtitleTrack(track.id);
    }
}
