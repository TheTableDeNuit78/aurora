import type {
    PlayerFilmSubtitlesState,
    PlayerTrack,
} from '../player-controls/player-controls.model';
import type { WebVideoControlsAdapter } from '../player-controls/web-video-controls.adapter';
import type { WebVideoTimeline } from '../player-controls/web-video-timeline';
import { pickExternalSubtitleFile } from './web-video-external-subtitles';
import { WebVideoSubtitleStyle } from './web-video-subtitle-style';
import {
    type WebVideoControlsSource,
    type WebVideoFilmAudio,
    type WebVideoFilmSubtitleDelay,
    WebVideoSourceTracks,
} from './web-video-source-tracks';

export type { WebVideoControlsSource };

export interface WebVideoSourceControlsBridgeConfig {
    video: HTMLVideoElement;
    adapter: WebVideoControlsAdapter;
    isLive: () => boolean;
    showCaptions: () => boolean;
    /** See `WebVideoControlsOptions.timeline` (the audio relay). */
    timeline?: () => WebVideoTimeline | null;
    /**
     * The subtitles inside the film, through the audio relay (C301); they
     * follow the panel's subtitle delay too (C291 b).
     */
    filmSubtitles?: WebVideoFilmSubtitleDelay & {
        readonly state: () => PlayerFilmSubtitlesState | null;
        readonly load: () => void;
        /**
         * 3R-TEL-SOUS-TITRES-EMBLEE-F5: the lines the PC read for the phone
         * before the relay; `choose` relays the film with that one shown.
         */
        readonly lines?: () => PlayerTrack[];
        readonly choose?: (index: number) => void;
    };
    /**
     * C416 A: the film's sounds the PC reads for the phone; `list` asks it
     * when ⚙ opens.
     */
    filmAudio?: WebVideoFilmAudio & { readonly list: () => void };
}

export class WebVideoSourceControlsBridge {
    private readonly config: WebVideoSourceControlsBridgeConfig;
    private readonly tracks: WebVideoSourceTracks;
    private readonly subtitleStyle = new WebVideoSubtitleStyle();
    private attached = false;
    private destroyed = false;

    private source: WebVideoControlsSource | null = null;

    constructor(config: WebVideoSourceControlsBridgeConfig) {
        this.config = config;
        this.tracks = new WebVideoSourceTracks({
            video: config.video,
            showCaptions: config.showCaptions,
            refresh: () => this.config.adapter.refresh(),
            filmSubtitles: config.filmSubtitles,
            filmAudio: config.filmAudio,
            // 3R-SOUS-TITRES-FICHIER-FILM-RELAYE-DECALES-F5: a loaded file
            // follows the relay's start, as the film's own lines do.
            ...(config.timeline
                ? {
                      timelineOffset: () =>
                          config.timeline?.()?.offsetSeconds ?? 0,
                  }
                : {}),
        });
    }

    attach(): void {
        if (this.attached || this.destroyed) {
            return;
        }

        this.subtitleStyle.attach(this.config.video);
        this.passDialogueOnly();
        this.config.adapter.attach(this.config.video, {
            isLive: this.config.isLive,
            getDuration: () => this.readDuration(),
            getAudioTracks: () => this.getAudioTracks(),
            setAudioTrack: (id) => this.setAudioTrack(id),
            getSubtitleTracks: () => this.getSubtitleTracks(),
            setSubtitleTrack: (id) => this.setSubtitleTrack(id),
            addExternalSubtitleFile: () => this.pickExternalSubtitle(),
            getSubtitleDelay: () => this.tracks.getSubtitleDelay(),
            setSubtitleDelay: (seconds) =>
                this.tracks.setSubtitleDelay(seconds),
            canAdjustSubtitleDelay: () => this.tracks.canAdjustSubtitleDelay(),
            getSubtitleFrameRate: () => this.tracks.getSubtitleFrameRate(),
            setSubtitleFrameRate: (rate) =>
                this.tracks.setSubtitleFrameRate(rate),
            getSubtitleStyle: () => this.subtitleStyle.current(),
            setSubtitleStyle: (style) => {
                this.subtitleStyle.set(style);
                this.passDialogueOnly();
            },
            getQualityLevels: () => this.tracks.getQualityLevels(),
            setQualityLevel: (id) => this.tracks.setQualityLevel(id),
            isAutoQualityEnabled: () => this.tracks.isAutoQualityEnabled(),
            getDecoding: () => this.tracks.getDecoding(),
            timeline: () => this.config.timeline?.() ?? null,
            toPresent: () =>
                this.source?.kind === 'phone'
                    ? (this.source.session.toPresent?.() ?? null)
                    : null,
            getFilmSubtitles: () => this.config.filmSubtitles?.state() ?? null,
            loadFilmSubtitles: () => this.config.filmSubtitles?.load(),
            getFilmSubtitleLines: () =>
                this.config.filmSubtitles?.lines?.() ?? [],
            chooseFilmSubtitle: (index) => {
                // Never two subtitles: the one shown goes off first.
                this.setSubtitleTrack(-1);
                this.config.filmSubtitles?.choose?.(index);
            },
            listFilmTracks: () => this.config.filmAudio?.list(),
        });
        this.attached = true;
    }

    setSource(source: WebVideoControlsSource): void {
        if (this.destroyed) {
            return;
        }

        this.source = source;
        this.tracks.setSource(source);
        this.config.adapter.refresh();
    }

    refreshInputs(): void {
        if (this.destroyed) {
            return;
        }

        this.tracks.refreshInputs();
        this.config.adapter.refresh();
    }

    clearSource(): void {
        if (this.destroyed) {
            return;
        }

        this.source = null;
        this.tracks.clearSource();
        this.config.adapter.refresh();
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }

        this.clearSource();
        this.tracks.destroy();
        this.subtitleStyle.destroy();
        if (this.attached) {
            this.config.adapter.detach();
            this.attached = false;
        }
        this.destroyed = true;
    }

    /** Idea 18: the one part of the style that is not a `::cue` rule. */
    private passDialogueOnly(): void {
        this.tracks.setDialogueOnly(
            this.subtitleStyle.current().dialogueOnly === true
        );
    }

    private pickExternalSubtitle(): void {
        // The picker is modal-slow: the stream can change (Up Next, zapping,
        // failover) before the user confirms. A pick made for one source must
        // never attach to its successor.
        const generation = this.tracks.getSourceGeneration();
        pickExternalSubtitleFile(this.config.video.ownerDocument, (file) => {
            if (
                this.destroyed ||
                this.tracks.getSourceGeneration() !== generation
            ) {
                return;
            }
            this.tracks.addExternalSubtitleFile(file);
            this.config.adapter.refresh();
        });
    }

    readDuration(): number {
        if (this.tracks.sourceKind !== 'mpegts' || this.config.isLive()) {
            return NaN;
        }

        const videoDuration = this.readFinitePositive(() => {
            return this.config.video.duration;
        });
        if (!Number.isNaN(videoDuration)) {
            return videoDuration;
        }

        const seekableEnd = this.readLastFinitePositiveEnd(() => {
            return this.config.video.seekable;
        });
        if (!Number.isNaN(seekableEnd)) {
            return seekableEnd;
        }

        return this.readLastFinitePositiveEnd(() => {
            return this.config.video.buffered;
        });
    }

    private getAudioTracks(): PlayerTrack[] {
        return this.tracks.getAudioTracks();
    }

    private setAudioTrack(id: number): void {
        this.tracks.setAudioTrack(id);
    }

    private getSubtitleTracks(): PlayerTrack[] {
        return this.tracks.getSubtitleTracks();
    }

    private setSubtitleTrack(id: number): void {
        this.tracks.setSubtitleTrack(id);
    }

    private readFinitePositive(read: () => number): number {
        try {
            const value = read();
            return Number.isFinite(value) && value > 0 ? value : NaN;
        } catch {
            return NaN;
        }
    }

    private readLastFinitePositiveEnd(read: () => TimeRanges): number {
        try {
            const ranges = read();
            for (let index = ranges.length - 1; index >= 0; index -= 1) {
                const end = ranges.end(index);
                if (Number.isFinite(end) && end > 0) {
                    return end;
                }
            }
        } catch {
            return NaN;
        }
        return NaN;
    }
}
