import type { Signal } from '@angular/core';
import type { PlayerSubtitleStyle } from '@iptvnator/shared/interfaces';
import type { PictureBarsAnswer } from './picture-bars';
import type { SubtitleFrameRate } from './subtitle-style';

export type PlayerStatus =
    'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

/** Which controls an engine supports. A control is only rendered when its flag is true. */
export interface PlayerControlsCapabilities {
    seek: boolean; // scrub bar / ±10s (VOD)
    /** Idea 43: a live channel goes back in what the player still holds. */
    liveBack?: boolean;
    volume: boolean;
    audioTracks: boolean;
    subtitles: boolean;
    /** Loading an external subtitle file (.srt/.vtt). */
    externalSubtitles: boolean;
    /** Adjusting the subtitle timing offset for the current playback. */
    subtitleDelay: boolean;
    /** Adjusting subtitle text size and color. */
    subtitleStyle: boolean;
    /** Manifest-driven: true only when the source exposes >1 video rendition. */
    qualityLevels: boolean;
    playbackSpeed: boolean;
    aspectRatio: boolean;
    pictureInPicture: boolean;
    fullscreen: boolean;
    seriesNavigation: boolean;
}

// Canonical shape lives in @iptvnator/shared/interfaces so the Electron main
// process validates IPC payloads against the identical contract.
export type { PlayerSubtitleStyle };

export interface PlayerTrack {
    id: number;
    label: string; // adapter pre-computes the display label
    selected: boolean;
    /** The engine's language tag (`fr`, `fre`, `fr-FR`…), when it has one. */
    language?: string;
    /**
     * 3R-ST-FORCEE-HLS: the engine flags the track as forced (HLS
     * `FORCED=YES`, a forced DASH text track), whatever its name says.
     */
    forced?: boolean;
    /**
     * Idea 17: subtitles that are pictures (a Blu-ray's, a DVD's) — the
     * menu says so, and no size nor colour applies to them.
     */
    picture?: boolean;
}

/**
 * `setQualityLevel(AUTO_QUALITY_LEVEL_ID)` re-enables the engine's adaptive
 * (ABR) selection, mirroring how `setSubtitleTrack(-1)` means "off".
 */
export const AUTO_QUALITY_LEVEL_ID = -1;

/**
 * Content title lines rendered over the player while the controls are visible
 * in fullscreen. Hosts pass display-ready strings; the controls never derive
 * them from playback data.
 */
export interface PlayerMediaTitle {
    /** Movie title, channel name, or series name. */
    primary: string;
    /** Optional second line, e.g. the "S01E03" label for series episodes. */
    secondary?: string | null;
    /** What the pause screen recalls (idea 24); none for live channels. */
    pause?: PlayerPauseDetails | null;
}

/**
 * The details of a film or an episode the pause screen writes under its
 * title: « Saison 2, épisode 3 — Name », or the year, then the summary.
 */
export interface PlayerPauseDetails {
    season?: number | null;
    episode?: number | null;
    /** The episode's own name, without the series nor its code. */
    episodeTitle?: string | null;
    /** A film's year. */
    year?: string | null;
    overview?: string | null;
}

/**
 * One stretch of the timeline the track draws as its own segment: a programme
 * of a catch-up recording. Hosts pass display-ready titles; the controls
 * clamp, order and gap-fill the list themselves.
 */
export interface PlayerTimelineSegment {
    startSeconds: number;
    endSeconds: number;
    /** Shown in the hover label as `Title · 12:40`; null for a plain gap. */
    title: string | null;
}

/**
 * The episode after the current one, for the "Up next" card. Series hosts
 * build it from their episode list; the controls decide when to show it.
 */
export interface PlayerUpNextItem {
    /** `S01E03`. */
    label: string;
    /** The episode's own name, without the series' nor the code; may be empty. */
    title: string;
    thumbnailUrl: string | null;
    /** Whether playback will advance automatically at the end of the episode. */
    showCountdown?: boolean;
    /** Watch progress in percent (0–100); null when never started. */
    progressPercent: number | null;
    /** The least the PLAYING episode lasts, when something tells it. */
    playingTitleSeconds?: number;
}

/**
 * The subtitles inside a film the element plays as it is (C301 step 2):
 * Electron's <video> sees none, so the menu offers to read them through the
 * audio relay. `offer`: a line to ask; `loading`: asked, the list not there
 * yet; `none`: the film has none; `pictures`: only picture ones (PGS, DVD),
 * which the relay cannot turn into text; `failed`: the relay could not take
 * the film (the line stays, to ask again).
 */
export type PlayerFilmSubtitlesState =
    'offer' | 'loading' | 'none' | 'pictures' | 'failed';

export interface PlayerPreset<T> {
    value: T;
    label: string;
}

/**
 * APK-MOBILE.md, 4.19: how the phone decodes a film Android plays. Missing:
 * nothing to say of it.
 */
export interface PlayerDecoding {
    /** The film's sound nothing here reads (« MP2 »): it plays without it. */
    unheardSound?: string;
    /** The phone's processor decodes the picture: more battery. */
    pictureOnProcessor?: boolean;
}

/** Idea 43: the seconds of a live channel the player holds. */
export interface PlayerLiveHeld {
    /** Behind the picture, as far back as one can go. */
    readonly behindSeconds: number;
    /** Ahead of it, up to the newest data. */
    readonly aheadSeconds: number;
}

export interface PlayerControlsState extends PlayerDecoding {
    status: PlayerStatus;
    /** Loading/error text for the player surface; '' when nothing to show. */
    statusMessage: string;
    stalled: boolean;
    positionSeconds: number;
    durationSeconds: number | null;
    isLive: boolean;
    /** A finite timeline: its time left and end time show, its jumps go. */
    canSeek: boolean;
    /**
     * C491 A (3R-SAUT-SANS-RANGE-RETOUR-A-0-F4): the timeline stands, but the
     * stream lets it jump nowhere — a film its server serves without `Range`,
     * whose every jump lands on 0. Its jumps are refused, with a word why.
     * Missing: false.
     */
    jumpsBlocked?: boolean;
    /**
     * DEFAUT-REPRISE-BARRE-TROIS-SECONDES-AVANT-F4: the second a resume really
     * started at, the keyframe before the one asked (C658 B), as the bar
     * shows it. Missing: it started where it was asked.
     */
    resumedSeconds?: number;
    /** Idea 43: missing on a film, and while nothing is held. */
    liveHeld?: PlayerLiveHeld;
    volume: number; // 0..1
    audioTracks: PlayerTrack[];
    subtitleTracks: PlayerTrack[];
    /** True when a subtitle track is active (selected id !== null/off). */
    subtitlesEnabled: boolean;
    /** Current subtitle timing offset; positive shows subtitles later. */
    subtitleDelaySeconds: number;
    /**
     * Idea 19: the frame rate the loaded file on screen was made for.
     * Missing: the subtitle shown is not a loaded file, nothing to choose.
     */
    subtitleFrameRate?: SubtitleFrameRate;
    /** Current subtitle presentation preferences. */
    subtitleStyle: PlayerSubtitleStyle;
    /** Null or missing: the engine offers nothing about them. */
    filmSubtitles?: PlayerFilmSubtitlesState | null;
    /**
     * 3R-TEL-SOUS-TITRES-EMBLEE-F5: the film's subtitles the PC read for the
     * phone, before any relay — kept out of `subtitleTracks`, which the
     * memory per title picks from at once (a cut nobody asked for). Ids:
     * the film's indexes, for {@link PlayerControlsCommands.chooseFilmSubtitle}.
     */
    filmSubtitleLines?: PlayerTrack[];
    /**
     * Per-level quality options ("1080p", …). A level reports `selected` only
     * while a manual selection is active; with ABR on, none is selected.
     */
    qualityLevels: PlayerTrack[];
    /** True while the engine picks the quality level itself (ABR/auto). */
    qualityAutoEnabled: boolean;
    playbackSpeed: number;
    speedPresets: ReadonlyArray<PlayerPreset<number>>;
    aspectRatio: string;
    aspectPresets: ReadonlyArray<PlayerPreset<string>>;
    /** Width / height of the picture; missing until the engine knows it. */
    pictureRatio?: number;
    pictureInPictureActive: boolean;
    canPictureInPicture: boolean;
    canPreviousEpisode: boolean;
    canNextEpisode: boolean;
}

/** Imperative command surface. All fire-and-forget (void). */
export interface PlayerControlsCommands {
    togglePlay(): void;
    seekTo(seconds: number): void;
    seekBy(deltaSeconds: number): void;
    setVolume(value: number): void; // 0..1
    setAudioTrack(id: number): void;
    setSubtitleTrack(id: number): void; // -1 = off
    /** Opens the engine's subtitle file picker; loads + selects the file. */
    addExternalSubtitleFile(): void;
    /** Reads the subtitles inside the film (`PlayerFilmSubtitlesState`). */
    loadFilmSubtitles?(): void;
    /**
     * 3R-TEL-SOUS-TITRES-EMBLEE-F5: a line of `filmSubtitleLines` — the film
     * moves to the relay, and that subtitle shows once it lists them.
     */
    chooseFilmSubtitle?(index: number): void;
    /**
     * C416 A: ⚙ opened — the film's sound tracks are read where the
     * element lists none (the phone, by the PC); its menu follows.
     */
    listFilmTracks?(): void;
    setSubtitleDelay(seconds: number): void;
    /** Idea 19: for the loaded file on screen only. */
    setSubtitleFrameRate?(rate: SubtitleFrameRate): void;
    setSubtitleStyle(style: PlayerSubtitleStyle): void;
    setQualityLevel(id: number): void; // AUTO_QUALITY_LEVEL_ID (-1) = auto
    setPlaybackSpeed(speed: number): void;
    setAspectRatio(value: string): void;
    /**
     * Idea 3: the black bars drawn inside the picture that shows now, for the
     * enlarged format. An engine without it cuts those of the widest film.
     */
    measurePictureBars?(): Promise<PictureBarsAnswer>;
    togglePictureInPicture(): void;
    /**
     * Live only: jumps ahead by the delay the controls measured, as far as
     * the stream has data, and resumes playback (idea 10). Optional: an
     * engine without it keeps the plain LIVE badge.
     */
    goToLive?(behindSeconds: number): void;
}

/**
 * What any engine implements to drive the shared controls. Intentionally has NO
 * component-lifecycle assumptions — a controller may live above the router
 * (background-playback readiness, subissue 04). Episode navigation and
 * fullscreen are NOT here: they are controls-component outputs / DOM affordances.
 */
export interface PlayerController {
    readonly capabilities: Signal<PlayerControlsCapabilities>;
    readonly state: Signal<PlayerControlsState>;
    readonly commands: PlayerControlsCommands;
}
