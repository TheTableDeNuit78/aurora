import { Signal, computed } from '@angular/core';
import { volumeIcon } from './controls-format.utils';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
} from './player-controls.model';

export interface ControlsViewModelDeps {
    state: Signal<PlayerControlsState>;
    capabilities: Signal<PlayerControlsCapabilities>;
    volume: Signal<number>;
    isFullscreen: Signal<boolean>;
    canFullscreenNative: () => boolean;
    showControls: Signal<boolean>;
    /** Whether the auto-hide layer currently wants the bar visible. */
    autoHideVisible: Signal<boolean>;
    anyMenuOpen: Signal<boolean>;
    /** A load the finger's own jump started (`ControlsFingerJumps.quiet`). */
    quietLoading?: Signal<boolean>;
}

/**
 * Pure, framework-light bundle of the controls' derived presentation signals.
 * Keeps the component lean: it derives status flags, track availability,
 * and the volume/fullscreen labels straight from the
 * controller state + capabilities. The component still owns the auto-hide
 * visibility (which depends on transient state) and binds these by name.
 */
export function createControlsViewModel(deps: ControlsViewModelDeps) {
    const { state, capabilities, volume, isFullscreen } = deps;

    const isLoading = computed(() => state().status === 'loading');
    const isPaused = computed(() => {
        const status = state().status;
        return (
            status === 'paused' ||
            status === 'idle' ||
            status === 'ended' ||
            status === 'error'
        );
    });
    const isPlaying = computed(() => state().status === 'playing');
    // 3R-ESPACE-DEFILE-PAGE (Hugo, 7 Dec 2026: « espace fait descendre la
    // page et ne met pas en pause le lecteur »): the button and the keys
    // pause a film that loads or buffers too — a <video> pauses mid-load,
    // and a burst of jumps hands Play/Pause to its restart (C2). Only an
    // error has nothing to toggle.
    const canTogglePlay = computed(() => state().status !== 'error');
    // A click on the picture keeps IPTVnator's rule: never while the film
    // loads or buffers, when a click on it is more often a stray one.
    const canTogglePlayFromSurface = computed(() => {
        const currentState = state();
        return (
            !currentState.stalled &&
            currentState.status !== 'loading' &&
            currentState.status !== 'error'
        );
    });

    const hasAudioTracks = computed(
        () => capabilities().audioTracks && state().audioTracks.length > 1
    );
    // External subtitle loading renders the button even with no embedded
    // tracks yet — loading a file is what creates the first one.
    const hasSubtitleTracks = computed(
        () =>
            (capabilities().subtitles && state().subtitleTracks.length > 0) ||
            capabilities().externalSubtitles ||
            Boolean(state().filmSubtitles)
    );
    const hasQualityLevels = computed(
        () => capabilities().qualityLevels && state().qualityLevels.length > 1
    );
    const volumeIconName = computed(() => volumeIcon(volume()));
    const canFullscreen = computed(
        () => capabilities().fullscreen && deps.canFullscreenNative()
    );

    const controlsAreVisible = computed(() => {
        if (!deps.showControls()) {
            return false;
        }
        return (
            deps.autoHideVisible() ||
            (isLoading() && !deps.quietLoading?.()) ||
            isPaused() ||
            deps.anyMenuOpen() ||
            Boolean(state().statusMessage)
        );
    });
    const hideCursor = computed(
        () =>
            deps.showControls() &&
            isFullscreen() &&
            isPlaying() &&
            !controlsAreVisible()
    );

    return {
        isLoading,
        isPaused,
        isPlaying,
        canTogglePlay,
        canTogglePlayFromSurface,
        hasAudioTracks,
        hasSubtitleTracks,
        hasQualityLevels,
        volumeIcon: volumeIconName,
        canFullscreen,
        controlsAreVisible,
        hideCursor,
    };
}
