import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
    PlayerPreset,
} from './player-controls.model';
import { PICTURE_FORMATS } from './picture-format';
import { DEFAULT_SUBTITLE_STYLE } from './subtitle-style';

export const DEFAULT_PLAYER_CAPABILITIES: PlayerControlsCapabilities = {
    seek: false,
    volume: false,
    audioTracks: false,
    subtitles: false,
    externalSubtitles: false,
    subtitleDelay: false,
    subtitleStyle: false,
    qualityLevels: false,
    playbackSpeed: false,
    aspectRatio: false,
    pictureInPicture: false,
    fullscreen: false,
    seriesNavigation: false,
};

export const DEFAULT_SPEED_PRESETS: ReadonlyArray<PlayerPreset<number>> = [
    { value: 0.5, label: '0.5×' },
    { value: 0.75, label: '0.75×' },
    { value: 1, label: '1×' },
    { value: 1.25, label: '1.25×' },
    { value: 1.5, label: '1.5×' },
    { value: 2, label: '2×' },
];

export function createEmptyControlsState(): PlayerControlsState {
    return {
        status: 'idle',
        statusMessage: '',
        stalled: false,
        positionSeconds: 0,
        durationSeconds: null,
        isLive: false,
        canSeek: false,
        volume: 1,
        audioTracks: [],
        subtitleTracks: [],
        subtitlesEnabled: false,
        subtitleDelaySeconds: 0,
        subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
        qualityLevels: [],
        qualityAutoEnabled: true,
        playbackSpeed: 1,
        speedPresets: DEFAULT_SPEED_PRESETS,
        aspectRatio: 'no',
        aspectPresets: PICTURE_FORMATS,
        pictureInPictureActive: false,
        canPictureInPicture: false,
        canPreviousEpisode: false,
        canNextEpisode: false,
    };
}
