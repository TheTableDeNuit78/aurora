import type { PhoneVideoSession } from '../phone-player/phone-video.model';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import type { WebVideoEngineTracks } from './web-video-engine-tracks';
import { filmSubtitleLabel } from './web-video-film-subtitle-label';
import { preferredFilmSubtitle } from './web-video-film-subtitles.auto';
import {
    documentLocale,
    nameAudioTracks,
} from './web-video-native-audio-tracks';

export interface WebVideoPhoneControlsConfig {
    showCaptions: () => boolean;
    refresh: () => void;
}

const SUBTITLES_OFF = -1;

/**
 * The tracks of a film Android plays in the phone app (4.19), under the names
 * the menus give every film's. Android shows no subtitle by itself: with
 * « show subtitles » on, the one it shows is chosen here, by the PC's rule
 * (`preferredFilmSubtitle`). The language remembered for a title, or the
 * settings', is the controls' own business (`ControlsTitleMemory`).
 */
export class WebVideoPhoneControls implements WebVideoEngineTracks {
    private session: PhoneVideoSession | null = null;
    private unsubscribe: (() => void) | null = null;
    /** By the menu, « none » included: the setting no longer counts. */
    private subtitlePicked = false;

    constructor(private readonly config: WebVideoPhoneControlsConfig) {}

    bind(session: PhoneVideoSession): void {
        this.clear();
        this.session = session;
        this.unsubscribe = session.subscribe(() => {
            this.applyCaptionState();
            this.config.refresh();
        });
        this.applyCaptionState();
    }

    clear(): void {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.session = null;
        this.subtitlePicked = false;
    }

    refreshInputs(): void {
        this.applyCaptionState();
    }

    getAudioTracks(): PlayerTrack[] {
        const sounds = this.session?.tracks().sounds ?? [];
        const labels = nameAudioTracks(sounds, documentLocale());
        return sounds.map(({ id, on, language }, position) => ({
            id,
            label: labels[position] ?? '',
            selected: on,
            language: language || undefined,
        }));
    }

    setAudioTrack(id: number): void {
        if (this.getAudioTracks().some((track) => track.id === id)) {
            this.session?.pick('sound', id);
        }
    }

    /** Android picks the picture that suits the network by itself. */
    getQualityLevels(): PlayerTrack[] {
        return [];
    }

    setQualityLevel(): void {
        // None to pick.
    }

    isAutoQualityEnabled(): boolean {
        return true;
    }

    getSubtitleTracks(): PlayerTrack[] {
        const captions = this.session?.tracks().captions ?? [];
        return captions.map((caption, position) => ({
            id: caption.id,
            label:
                filmSubtitleLabel(
                    { language: caption.language, title: caption.label },
                    documentLocale()
                ) || `Subtitle ${position + 1}`,
            selected: caption.on,
            language: caption.language || undefined,
            ...(caption.forced ? { forced: true } : {}),
            ...(caption.picture ? { picture: true } : {}),
        }));
    }

    setSubtitleTrack(id: number): void {
        if (
            id !== SUBTITLES_OFF &&
            !this.getSubtitleTracks().some((track) => track.id === id)
        ) {
            return;
        }
        this.subtitlePicked = true;
        this.show(id);
    }

    setSubtitleLines(delay: number, dialogueOnly: boolean): void {
        this.session?.setLines(delay, dialogueOnly);
    }

    canDelaySubtitle(): boolean {
        return this.getSubtitleTracks().some(({ selected }) => selected);
    }

    private applyCaptionState(): void {
        if (!this.session || this.subtitlePicked) return;
        const { sounds, captions } = this.session.tracks();
        const wanted = this.config.showCaptions()
            ? preferredFilmSubtitle(
                  captions,
                  documentLocale(),
                  sounds.find(({ on }) => on)?.language ?? ''
              )
            : undefined;
        this.show(wanted?.id ?? SUBTITLES_OFF);
    }

    private show(id: number): void {
        const captions = this.session?.tracks().captions ?? [];
        const shown = captions.find(({ on }) => on)?.id ?? SUBTITLES_OFF;
        if (id !== shown) this.session?.pick('caption', id);
    }
}
