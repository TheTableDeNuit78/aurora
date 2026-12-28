import {
    decodingOf,
    type PhoneVideoSession,
    type PhoneVideoTrack,
    type PhoneVideoTracks,
} from '../phone-player/phone-video.model';
import type {
    PlayerDecoding,
    PlayerTrack,
} from '../player-controls/player-controls.model';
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
 * The one picked, in a channel Android opened again (4.24): numbered anew, two
 * that say the same of themselves are told apart by their number alone.
 */
function pickedAgain(
    tracks: readonly PhoneVideoTrack[],
    picked: PhoneVideoTrack
): PhoneVideoTrack | undefined {
    const alike = tracks.filter(
        (track) =>
            track.language === picked.language &&
            track.label === picked.label &&
            !track.forced === !picked.forced &&
            !track.picture === !picked.picture
    );
    return alike.find(({ id }) => id === picked.id) ?? alike[0];
}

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
    private soundPicked: PhoneVideoTrack | null = null;
    /** By the menu; null, « none »: the setting no longer counts. */
    private subtitlePicked: PhoneVideoTrack | null | undefined;

    constructor(private readonly config: WebVideoPhoneControlsConfig) {}

    bind(session: PhoneVideoSession): void {
        this.clear();
        this.session = session;
        this.unsubscribe = session.subscribe(() => {
            this.keepSound();
            this.applyCaptionState();
            this.config.refresh();
        });
        this.applyCaptionState();
    }

    clear(): void {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.session = null;
        this.soundPicked = null;
        this.subtitlePicked = undefined;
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
        const sounds = this.session?.tracks().sounds ?? [];
        const picked = sounds.find((sound) => sound.id === id);
        if (!picked) return;
        this.soundPicked = picked;
        this.session?.pick('sound', id);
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
        const captions = this.session?.tracks().captions ?? [];
        const picked = captions.find((caption) => caption.id === id) ?? null;
        if (!picked && id !== SUBTITLES_OFF) return;
        this.subtitlePicked = picked;
        this.show(id);
    }

    setSubtitleLines(delay: number, dialogueOnly: boolean): void {
        this.session?.setLines(delay, dialogueOnly);
    }

    canDelaySubtitle(): boolean {
        return this.getSubtitleTracks().some(({ selected }) => selected);
    }

    getDecoding(): PlayerDecoding {
        return this.session ? decodingOf(this.session.tracks()) : {};
    }

    private keepSound(): void {
        if (!this.session || !this.soundPicked) return;
        const { sounds } = this.session.tracks();
        const kept = pickedAgain(sounds, this.soundPicked);
        if (kept && !kept.on) this.session.pick('sound', kept.id);
    }

    private applyCaptionState(): void {
        if (!this.session) return;
        const wanted = this.wantedCaption(this.session.tracks());
        this.show(wanted?.id ?? SUBTITLES_OFF);
    }

    private wantedCaption({
        sounds,
        captions,
    }: PhoneVideoTracks): PhoneVideoTrack | null | undefined {
        const picked = this.subtitlePicked;
        if (picked !== undefined) {
            return picked && pickedAgain(captions, picked);
        }
        if (!this.config.showCaptions()) return undefined;
        return preferredFilmSubtitle(
            captions,
            documentLocale(),
            sounds.find(({ on }) => on)?.language ?? ''
        );
    }

    private show(id: number): void {
        const captions = this.session?.tracks().captions ?? [];
        const shown = captions.find(({ on }) => on)?.id ?? SUBTITLES_OFF;
        if (id !== shown) this.session?.pick('caption', id);
    }
}
