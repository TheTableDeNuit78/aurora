import type Hls from 'hls.js';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import type { SubtitleFrameRate } from '../player-controls/subtitle-style';
import type { ShakaVideoSession } from '../shaka-engine/shaka-video-session';
import type { ExternalSubtitleFile } from './external-subtitle-cues.util';
import { WebVideoExternalSubtitles } from './web-video-external-subtitles';
import { WebVideoHlsControls } from './web-video-hls-controls';
import { WebVideoNativeAudioTracks } from './web-video-native-audio-tracks';
import { WebVideoNativeTextTracks } from './web-video-native-text-tracks';
import { WebVideoShakaControls } from './web-video-shaka-controls';

export type WebVideoControlsSource =
    | { kind: 'native' }
    | { kind: 'mpegts' }
    | { kind: 'hls'; hls: Hls }
    | { kind: 'shaka'; session: ShakaVideoSession };

export interface WebVideoSourceTracksConfig {
    video: HTMLVideoElement;
    showCaptions: () => boolean;
    /**
     * Notifies the owning controls UI that track state changed. Legacy players
     * have no shared controls to refresh and leave it unset — they use this
     * class purely to apply the caption preference.
     */
    refresh?: () => void;
    /**
     * Set by hosts that keep the engine's own caption UI (the preference-off
     * players). The caption preference then seeds each new source instead of
     * staying authoritative, so the vendor caption menu keeps working once
     * playback is running. Shared controls own the caption UI and omit it.
     */
    vendorCaptionControls?: boolean;
    /** C291 b: the relayed film's subtitles follow the panel's delay. */
    filmSubtitles?: WebVideoFilmSubtitleDelay;
    /**
     * C416 A: the film's sound tracks the PC read, for a browser whose
     * element lists none (Chrome on a phone).
     */
    filmAudio?: WebVideoFilmAudio;
    /**
     * The film's second at the element's 0 (the audio relay's start): a
     * loaded subtitle file follows it, re-read at each `loadstart` of the
     * element (3R-SOUS-TITRES-FICHIER-FILM-RELAYE-DECALES-F5).
     */
    timelineOffset?: () => number;
}

/** The film's sounds through the PC's relay (C416 A). */
export interface WebVideoFilmAudio {
    readonly tracks: () => PlayerTrack[];
    readonly select: (id: number) => void;
}

/** What the subtitle delay needs of the relayed film's subtitles. */
export interface WebVideoFilmSubtitleDelay {
    /** Each value the panel's delay takes, 0 again at each new source. */
    readonly setDelay?: (seconds: number) => void;
    /** Idea 18, « Dialogue only »: told again at each new source. */
    readonly setDialogueOnly?: (on: boolean) => void;
    /** A track of the relayed film is the subtitle shown. */
    readonly isShowing?: () => boolean;
}

/**
 * Owns the per-source audio/subtitle track controllers of a web video engine.
 *
 * It is deliberately free of any controls-UI dependency so both the shared
 * controls bridge and the legacy (vendor-chrome) players apply the
 * `showCaptions` preference through the exact same code path.
 */
export class WebVideoSourceTracks {
    private readonly config: WebVideoSourceTracksConfig;
    private readonly hlsControls: WebVideoHlsControls;
    private readonly shakaControls: WebVideoShakaControls;
    private readonly nativeTextTracks: WebVideoNativeTextTracks;
    private readonly nativeAudioTracks: WebVideoNativeAudioTracks;
    private readonly externalSubtitles: WebVideoExternalSubtitles;
    private source: WebVideoControlsSource | null = null;
    private sourceGeneration = 0;
    private playbackStarted = false;
    private playingListener: (() => void) | null = null;
    private loadStartListener: (() => void) | null = null;
    private emptiedListener: (() => void) | null = null;
    private destroyed = false;

    constructor(config: WebVideoSourceTracksConfig) {
        this.config = config;
        const refresh = () => config.refresh?.();
        const playbackStarted = config.vendorCaptionControls
            ? () => this.playbackStarted
            : undefined;
        this.hlsControls = new WebVideoHlsControls({
            showCaptions: config.showCaptions,
            refresh,
            playbackStarted,
        });
        this.shakaControls = new WebVideoShakaControls({
            showCaptions: config.showCaptions,
            refresh,
            playbackStarted,
        });
        this.externalSubtitles = new WebVideoExternalSubtitles({
            getVideo: () => this.config.video,
            deselectEngineSubtitles: () => this.applyEngineSubtitleTrack(-1),
            refresh,
            timelineOffset: config.timelineOffset,
        });
        if (config.timelineOffset) {
            // Each new start of a relayed film goes through a load() of the
            // element; `loadstart` comes after it, nothing active yet (no
            // line drawn), and while a burst of jumps waits, the stream
            // still shown keeps the start its lines were placed for.
            // `loadeddata`: a stream started on a keyframe said its second
            // with its metadata just before (C658 B).
            const listener = () => this.externalSubtitles.syncTimeline();
            this.loadStartListener = listener;
            config.video.addEventListener('loadstart', listener);
            config.video.addEventListener('loadeddata', listener);
        }
        if (typeof config.video.addEventListener === 'function') {
            // Every reload of a played element (an engine bringing a cut
            // channel back, a relay's restart) empties it first; a loaded
            // file's line on screen must not outlive it
            // (3R-SOUS-TITRES-COLLES-REPRISE-HLS-F5). A stand-in element
            // without events has nothing to reload.
            const listener = () => this.externalSubtitles.clearDrawnLines();
            this.emptiedListener = listener;
            config.video.addEventListener('emptied', listener);
        }
        this.nativeTextTracks = new WebVideoNativeTextTracks({
            video: config.video,
            showCaptions: config.showCaptions,
            refresh,
            playbackStarted,
            excludeTrack: (track) => this.externalSubtitles.ownsTrack(track),
        });
        this.nativeAudioTracks = new WebVideoNativeAudioTracks({
            video: config.video,
            refresh,
        });
        if (config.vendorCaptionControls) {
            const listener = () => {
                this.playbackStarted = true;
            };
            this.playingListener = listener;
            config.video.addEventListener('playing', listener);
        }
    }

    get sourceKind(): WebVideoControlsSource['kind'] | null {
        return this.source?.kind ?? null;
    }

    /**
     * Changes whenever the bound source changes. Asynchronous work started
     * against one source (the external subtitle file picker) captures this and
     * bails when it no longer matches, so a pick cannot land on a later stream.
     */
    getSourceGeneration(): number {
        return this.sourceGeneration;
    }

    setSource(source: WebVideoControlsSource): void {
        if (this.destroyed) {
            return;
        }

        this.sourceGeneration += 1;
        this.clearActiveSource();
        this.source = source;
        // A new source starts unsettled so its own defaults are seeded again.
        this.playbackStarted = false;
        if (source.kind === 'hls') {
            this.hlsControls.bind(source.hls);
        } else if (source.kind === 'shaka') {
            this.shakaControls.bind(source.session);
        } else {
            // Native files, the audio relay and mpegts.js all play in the
            // element itself: its own track lists are the source's tracks.
            this.nativeTextTracks.bind();
            this.nativeAudioTracks.bind();
        }
    }

    refreshInputs(): void {
        if (this.destroyed) {
            return;
        }

        if (this.source?.kind === 'hls') {
            this.hlsControls.refreshInputs();
        } else if (this.source?.kind === 'shaka') {
            this.shakaControls.refreshInputs();
        } else if (this.source) {
            this.nativeTextTracks.refreshInputs();
        }
    }

    clearSource(): void {
        if (this.destroyed) {
            return;
        }

        this.sourceGeneration += 1;
        this.clearActiveSource();
        this.source = null;
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }

        this.clearSource();
        if (this.playingListener) {
            this.config.video.removeEventListener(
                'playing',
                this.playingListener
            );
            this.playingListener = null;
        }
        if (this.loadStartListener) {
            this.config.video.removeEventListener(
                'loadstart',
                this.loadStartListener
            );
            this.config.video.removeEventListener(
                'loadeddata',
                this.loadStartListener
            );
            this.loadStartListener = null;
        }
        if (this.emptiedListener) {
            this.config.video.removeEventListener(
                'emptied',
                this.emptiedListener
            );
            this.emptiedListener = null;
        }
        this.destroyed = true;
    }

    getAudioTracks(): PlayerTrack[] {
        if (this.source?.kind === 'hls') {
            return this.hlsControls.getAudioTracks();
        }
        if (this.source?.kind === 'shaka') {
            return this.shakaControls.getAudioTracks();
        }
        if (!this.source) return [];
        const own = this.nativeAudioTracks.getAudioTracks();
        // C416 A: the element lists none — the PC's reading, if any.
        return own.length > 0 ? own : (this.config.filmAudio?.tracks() ?? []);
    }

    setAudioTrack(id: number): void {
        if (this.source?.kind === 'hls') {
            this.hlsControls.setAudioTrack(id);
        } else if (this.source?.kind === 'shaka') {
            this.shakaControls.setAudioTrack(id);
        } else if (this.source) {
            if (this.nativeAudioTracks.getAudioTracks().length > 0)
                this.nativeAudioTracks.setAudioTrack(id);
            else this.config.filmAudio?.select(id);
        }
    }

    getQualityLevels(): PlayerTrack[] {
        if (this.source?.kind === 'hls') {
            return this.hlsControls.getQualityLevels();
        }
        if (this.source?.kind === 'shaka') {
            return this.shakaControls.getQualityLevels();
        }
        // Native and raw MPEG-TS sources carry a single video rendition.
        return [];
    }

    setQualityLevel(id: number): void {
        if (this.source?.kind === 'hls') {
            this.hlsControls.setQualityLevel(id);
        } else if (this.source?.kind === 'shaka') {
            this.shakaControls.setQualityLevel(id);
        }
    }

    isAutoQualityEnabled(): boolean {
        if (this.source?.kind === 'hls') {
            return this.hlsControls.isAutoQualityEnabled();
        }
        if (this.source?.kind === 'shaka') {
            return this.shakaControls.isAutoQualityEnabled();
        }
        return true;
    }

    getSubtitleTracks(): PlayerTrack[] {
        // The native enumeration excludes external tracks, so appending them
        // here is collision-free for every source kind.
        return [
            ...this.getEngineSubtitleTracks(),
            ...this.externalSubtitles.getTracks(),
        ];
    }

    setSubtitleTrack(id: number): void {
        if (this.externalSubtitles.ownsTrackId(id)) {
            // select() also turns the engine-owned selection off.
            this.externalSubtitles.select(id);
            return;
        }
        this.externalSubtitles.deselectAll();
        this.applyEngineSubtitleTrack(id);
    }

    /** Loads a user-picked subtitle file and selects it. */
    addExternalSubtitleFile(file: ExternalSubtitleFile): boolean {
        return this.externalSubtitles.addFromFile(file);
    }

    /**
     * C291 b: the panel's one subtitle delay, for the subtitle shown, a
     * loaded file's or the relayed film's. The files keep the value (one
     * loaded later takes it; 0 again with them at each new source) and the
     * film's lines follow each value it takes.
     */
    getSubtitleDelay(): number {
        return this.externalSubtitles.getDelay();
    }

    setSubtitleDelay(seconds: number): void {
        this.externalSubtitles.setDelay(seconds);
        this.passSettingsToFilm();
    }

    /** Idea 18: on the same lines as the delay, the only ones the app has. */
    setDialogueOnly(on: boolean): void {
        this.externalSubtitles.setDialogueOnly(on);
        this.passSettingsToFilm();
    }

    /**
     * Delay re-times owned cues only — a loaded file's, or the relayed
     * film's lines — so the UI is offered exactly while one of those is the
     * track rendering: with a stream's own track selected the row would be
     * enabled yet visually inert.
     */
    canAdjustSubtitleDelay(): boolean {
        return (
            this.externalSubtitles.hasSelectedTrack() ||
            this.config.filmSubtitles?.isShowing?.() === true
        );
    }

    /** Idea 19: a loaded file's only — the film's own lines fit the film. */
    getSubtitleFrameRate(): SubtitleFrameRate | undefined {
        return this.externalSubtitles.getFrameRate();
    }

    setSubtitleFrameRate(rate: SubtitleFrameRate): void {
        this.externalSubtitles.setFrameRate(rate);
    }

    private passSettingsToFilm(): void {
        const film = this.config.filmSubtitles;
        film?.setDelay?.(this.externalSubtitles.getDelay());
        film?.setDialogueOnly?.(this.externalSubtitles.isDialogueOnly());
    }

    private getEngineSubtitleTracks(): PlayerTrack[] {
        if (this.source?.kind === 'hls') {
            return this.hlsControls.getSubtitleTracks();
        }
        if (this.source?.kind === 'shaka') {
            return this.shakaControls.getSubtitleTracks();
        }
        return this.source ? this.nativeTextTracks.getSubtitleTracks() : [];
    }

    private applyEngineSubtitleTrack(id: number): void {
        if (this.source?.kind === 'hls') {
            this.hlsControls.setSubtitleTrack(id);
        } else if (this.source?.kind === 'shaka') {
            this.shakaControls.setSubtitleTrack(id);
        } else if (this.source) {
            this.nativeTextTracks.setSubtitleTrack(id);
        }
    }

    private clearActiveSource(): void {
        // External files correct one specific stream; drop them with it.
        this.externalSubtitles.clear();
        // Their delay went back to 0: the film's lines with it. And the
        // relay, made after the controls, learns here what was remembered.
        this.passSettingsToFilm();
        if (this.source?.kind === 'hls') {
            this.hlsControls.clear();
        } else if (this.source?.kind === 'shaka') {
            this.shakaControls.clear();
        } else if (this.source) {
            this.nativeTextTracks.clear();
            this.nativeAudioTracks.clear();
        }
    }
}
