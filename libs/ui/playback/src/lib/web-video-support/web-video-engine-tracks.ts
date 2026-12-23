import type { PlayerTrack } from '../player-controls/player-controls.model';

/**
 * What the menus ask of a source that lists its own tracks (hls.js, Shaka)
 * instead of the element: `WebVideoSourceTracks` binds one at a time.
 */
export interface WebVideoEngineTracks {
    getAudioTracks(): PlayerTrack[];
    setAudioTrack(id: number): void;
    getQualityLevels(): PlayerTrack[];
    setQualityLevel(id: number): void;
    isAutoQualityEnabled(): boolean;
    getSubtitleTracks(): PlayerTrack[];
    /** -1: none. */
    setSubtitleTrack(id: number): void;
    refreshInputs(): void;
    clear(): void;
}
