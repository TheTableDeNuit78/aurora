import type {
    PlayerDecoding,
    PlayerTrack,
} from '../player-controls/player-controls.model';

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
    /**
     * A source whose lines are not the element's: the panel's delay, in
     * seconds, and « dialogue only ».
     */
    setSubtitleLines?(delay: number, dialogueOnly: boolean): void;
    /** Its subtitle shown now follows that delay. */
    canDelaySubtitle?(): boolean;
    /** A source that is not decoded by the element. */
    getDecoding?(): PlayerDecoding;
    refreshInputs(): void;
    clear(): void;
}
