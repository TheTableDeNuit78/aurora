import { inject } from '@angular/core';
import type { AudioRelayAudioTrack } from '@iptvnator/shared/interfaces';
import {
    localTitleMemoryStore,
    PLAYER_TITLE_SOURCE,
    type PlayerTitleSource,
    type TitleMemoryStore,
    titleMemoryKeys,
} from '../player-controls/controls-title-memory';
import { trackByLabel } from '../player-controls/track-by-label';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import {
    findPreferredAudioTrack,
    PLAYER_PREFERRED_LANGUAGES,
    type PlayerPreferredLanguages,
} from '../player-controls/preferred-language';
import {
    documentLocale,
    nameAudioTracks,
} from '../web-video-support/web-video-native-audio-tracks';

/**
 * C423 B — the film's language on the phone, from its first frame (Hugo,
 * 9 Dec 2026 at 01:45: « Pour le premier choix, le B. »; the choice:
 * `notes/JOURNAL.md`, « ### C423 »). The phone's Chrome lists no sound of a
 * file: the language remembered for the title (idea 35) or the settings'
 * one (idea 36) only reached the player when ⚙ asked the PC for the list,
 * and the film switched with a cut. The relay's opening lists the sounds
 * already: the wanted one is posed before its stream loads.
 */
export interface WantedSound {
    /** The « Language » line remembered for the title. */
    readonly label?: string;
    /** The settings' language (ISO 639-1); `''`: none. */
    readonly language?: string;
}

/**
 * The « Language » menu's lines of the sounds the PC listed (one name per
 * track: `nameAudioTracks` maps the list), `playing` checked.
 */
export function relaySoundLines(
    listed: readonly AudioRelayAudioTrack[],
    playing: number
): PlayerTrack[] {
    const labels = nameAudioTracks(
        listed.map((track) => ({
            language: track.language,
            label: track.title,
        })),
        documentLocale()
    );
    return listed.map((track, position) => ({
        id: track.index,
        label: labels[position],
        selected: track.index === playing,
        language: track.language || undefined,
    }));
}

/**
 * The `-map 0:a:N` of the wanted sound, the way the controls restore it
 * (`ControlsTitleMemory.restore`): the remembered line, else the settings'
 * language; 0 — the film's first — when nothing is wanted, found, or to
 * choose.
 */
export function wantedRelayTrack(
    listed: readonly AudioRelayAudioTrack[] | undefined,
    wanted: WantedSound | null | undefined
): number {
    if (!wanted || !listed || listed.length < 2) return 0;
    const lines = relaySoundLines(listed, -1);
    const found =
        trackByLabel(lines, wanted.label) ??
        findPreferredAudioTrack(lines, wanted.language ?? '');
    return found?.id ?? 0;
}

/**
 * The sound wanted for the title that plays: its remembered line (per
 * series for an episode), else the settings' language; null: none.
 */
export function titleWantedSound(
    title: PlayerTitleSource | null,
    preferred: PlayerPreferredLanguages | null,
    store: TitleMemoryStore = localTitleMemoryStore()
): WantedSound | null {
    const key = title?.playbackSessionKey();
    const label = key
        ? store.read(titleMemoryKeys(key).title)?.audio
        : undefined;
    const language = preferred?.audio() ?? '';
    if (label === undefined && !language) return null;
    return { ...(label === undefined ? {} : { label }), language };
}

/** The settings' languages, and the sound wanted of the title that plays. */
export interface PlayerWantedSound {
    readonly languages: PlayerPreferredLanguages | null;
    /** Asked when a film opens: the title that plays is known by then. */
    readonly sound: () => WantedSound | null;
}

/** What a player reads of the two. An injection context. */
export function injectWantedSound(): PlayerWantedSound {
    const title = inject(PLAYER_TITLE_SOURCE, { optional: true });
    const languages = inject(PLAYER_PREFERRED_LANGUAGES, { optional: true });
    return { languages, sound: () => titleWantedSound(title, languages) };
}
