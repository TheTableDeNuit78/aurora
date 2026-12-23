import type {
    AudioRelaySubtitleCue,
    AudioRelaySubtitleTrack,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import { clampSubtitleDelay } from '../player-controls/subtitle-style';
import { dialogueOnly } from './subtitle-dialogue-only.util';
import {
    anyTextTrackShows,
    playingSoundLanguage,
    preferredFilmSubtitle,
} from './web-video-film-subtitles.auto';
import {
    elementLocale,
    filmSubtitleLabel,
    filmSubtitleLanguage,
} from './web-video-film-subtitle-label';

/**
 * The subtitles inside a film the main process relays.
 *
 * Hugo, 3 Dec 2026 at 01:10: « si je l'ecoute dans l'app on peut changer la
 * langue de l'audio? » then « pareil pour les sous titres ». Electron's
 * <video> sees no subtitle track of an MKV or an MP4; the relay's ffmpeg
 * reads them as WebVTT and keeps each line on the film's clock (seconds from
 * the film's start, even after a jump). This reads them every second, gives
 * each language a track of its own on the element — the native subtitle menu
 * then lists it like any other — and puts each line at « film second − the
 * relay's start », again at each jump.
 *
 * C291 b (Hugo, 3 Dec 2026 at 01:23): the player panel's subtitle delay —
 * one value for the subtitle shown, a loaded file's or the film's — moves
 * every line too, those already placed and those read later, and each jump
 * keeps it: a line goes at « film second − the relay's start + the delay ».
 * Only the track that shows moves then; another one moves as it shows (idea
 * 19: a step held on a film of 30 languages cost 232 ms for all of them, 6 ms
 * for the one seen).
 *
 * A track `addTextTrack` made never leaves the element: when the relay stops,
 * its tracks lose their lines, go `disabled` and leave the menu through
 * {@link isRetiredFilmSubtitleTrack}; a later film with a track of the same
 * name and language takes the retired one back instead of adding another.
 */

/** The bridge's read: the lines since `after`; null once the relay closed. */
export type FilmSubtitlesRead = (
    token: string,
    after: number
) => Promise<AudioRelaySubtitlesUpdate | null>;

export interface WebVideoFilmSubtitlesConfig {
    readonly video: HTMLVideoElement;
    readonly warn?: (...args: unknown[]) => void;
    /** The relay listed the film's subtitles, maybe none (C301 step 2). */
    readonly onListed?: () => void;
    /**
     * 3R-ST-FILM-PREFERENCE: the « show subtitles » setting. On at a film's
     * first list, a track in the interface's language shows by itself.
     */
    readonly showCaptions?: () => boolean;
}

/** Wait between the answer of a read and the next read. */
export const FILM_SUBTITLES_READ_INTERVAL_MS = 1000;
/**
 * The same while the relay has not listed the film's tracks (it could not
 * before it opened: the account's one place was taken): the menu cannot name
 * them until then.
 */
const FILM_SUBTITLES_LISTING_INTERVAL_MS = 250;

type CueConstructor = new (start: number, end: number, text: string) => VTTCue;

interface FilmTrackRecord {
    readonly track: TextTrack;
    readonly label: string;
    readonly language: string;
}

/** Every film track each element got, for good: `addTextTrack` has no undo. */
const filmTracksByVideo = new WeakMap<HTMLVideoElement, FilmTrackRecord[]>();

/** The film tracks no film uses now: kept off the subtitle menu. */
const retiredTracks = new WeakSet<TextTrack>();

/** True for a film track whose relay stopped: the menu leaves it out. */
export function isRetiredFilmSubtitleTrack(track: TextTrack): boolean {
    return retiredTracks.has(track);
}

/**
 * 3R-TEL-SOUS-TITRES-EMBLEE-F5: the track ⚙ chose before its relay, shown
 * at the relay's first list — the subtitle menu takes it as its choice, as if
 * touched there (an « off » kept from before would hide it again).
 */
const chosenTracks = new WeakMap<HTMLVideoElement, TextTrack>();

/** The film track ⚙ chose before its relay, until the menu takes it. */
export function chosenFilmSubtitleTrack(
    video: HTMLVideoElement
): TextTrack | null {
    return chosenTracks.get(video) ?? null;
}

/** The menu took it, or another choice came: forgotten. */
export function forgetChosenFilmSubtitleTrack(video: HTMLVideoElement): void {
    chosenTracks.delete(video);
}

interface FilmTrackLines {
    readonly track: TextTrack;
    /** The cues on the track now, to take off at a jump or at the end. */
    placed: VTTCue[];
    /** Its lines moved while it did not show: to place again as it shows. */
    stale: boolean;
}

interface FilmSession {
    readonly token: string;
    readonly read: FilmSubtitlesRead;
    readonly Cue: CueConstructor;
    offsetSeconds: number;
    after: number;
    timer: ReturnType<typeof setTimeout> | null;
    /** A read failed and none answered since: one warning per failure run. */
    failing: boolean;
    /** The film's track indexes, once the relay listed them. */
    listed: Set<number> | null;
    /** No text track, but the relay saw picture ones. */
    picturesOnly: boolean;
    /** By the film's track index. */
    readonly tracks: Map<number, FilmTrackLines>;
    /** Every line received, by track index, in the order it came. */
    readonly lines: Map<number, AudioRelaySubtitleCue[]>;
    /** The lines already received, so one sent twice is shown once. */
    readonly seen: Set<string>;
    /** The setting's choice waits for the sound playing to be known. */
    choosing: boolean;
}

export class WebVideoFilmSubtitles {
    private session: FilmSession | null = null;
    /**
     * The panel's delay: not the session's, it outlives a film. Whoever
     * holds the panel's value sets it again at each change, 0 at each new
     * source (`WebVideoSourceTracks`).
     */
    private delaySeconds = 0;
    /** Idea 18: held as the delay is. */
    private onlyDialogue = false;
    /** 3R-ST-FILM-PREFERENCE: the setting chose (or passed) for this film. */
    private filmChosen = false;
    /** This film's tracks that showed when its last relay stopped. */
    private shownAtStop = new Set<TextTrack>();
    /** The film index ⚙ chose before the relay listed (want). */
    private wanted: number | null = null;

    constructor(private readonly config: WebVideoFilmSubtitlesConfig) {}

    /**
     * 3R-TEL-SOUS-TITRES-EMBLEE-F5: the next relay's first list shows this
     * film track (`index`, `-map 0:s:N`); null forgets it (a refused relay).
     */
    want(index: number | null): void {
        this.wanted = index;
    }

    /** A relay took a film that started at `offsetSeconds`: reads its lines. */
    start(token: string, offsetSeconds: number, read: FilmSubtitlesRead): void {
        this.stop();
        const video = this.config.video;
        const Cue = (globalThis as { VTTCue?: CueConstructor }).VTTCue;
        if (
            typeof video.addTextTrack !== 'function' ||
            typeof Cue !== 'function'
        ) {
            return;
        }
        const session: FilmSession = {
            token,
            read,
            Cue,
            offsetSeconds: Number.isFinite(offsetSeconds) ? offsetSeconds : 0,
            after: 0,
            timer: null,
            failing: false,
            listed: null,
            picturesOnly: false,
            tracks: new Map(),
            lines: new Map(),
            seen: new Set(),
            choosing: false,
        };
        this.session = session;
        video.textTracks?.addEventListener?.('change', this.placeShown);
        this.readNext(session);
    }

    /**
     * How many subtitles the relayed film has; null while the relay has not
     * listed them yet, or when no film is relayed.
     */
    listedCount(): number | null {
        return this.session?.listed?.size ?? null;
    }

    /** 3R-MENU-SOUS-TITRES-EN-IMAGE: what the menu says once it listed none. */
    noSubtitleState(): 'none' | 'pictures' {
        return this.session?.picturesOnly ? 'pictures' : 'none';
    }

    /** The relay restarted at another film second: every line moves. */
    setOffset(offsetSeconds: number): void {
        const session = this.session;
        if (!session || !Number.isFinite(offsetSeconds)) return;
        session.offsetSeconds = offsetSeconds;
        this.placeAll(session);
    }

    /**
     * C291 b: the panel's subtitle delay changed: every line moves at once,
     * again from its film seconds — never from where it was, so steps that
     * add up to 0 put each line back exactly where it was.
     */
    setDelay(seconds: number): void {
        const delay = clampSubtitleDelay(seconds);
        if (delay === this.delaySeconds) return;
        this.delaySeconds = delay;
        const session = this.session;
        if (session) this.placeAll(session);
    }

    /** Idea 18: every line again, with the words only or as in the film. */
    setDialogueOnly(on: boolean): void {
        if (on === this.onlyDialogue) return;
        this.onlyDialogue = on;
        const session = this.session;
        if (session) this.placeAll(session);
    }

    /** True while a track of the relayed film is the subtitle shown. */
    hasShowingTrack(): boolean {
        const session = this.session;
        if (!session) return false;
        for (const entry of session.tracks.values()) {
            if (entry.track.mode === 'showing') return true;
        }
        return false;
    }

    /**
     * The relay stopped: no more reads, and its tracks leave the menu.
     * `filmEnds`: another film comes, or none (the relay's `reset()`) — the
     * next relay is not this film's again: its choice and what showed are
     * forgotten. Without it (an error, a relay asked again) they are kept.
     */
    stop(filmEnds = false): void {
        const session = this.session;
        this.session = null;
        if (filmEnds) {
            this.filmChosen = false;
            this.shownAtStop = new Set();
            this.wanted = null;
            chosenTracks.delete(this.config.video);
        }
        if (!session) return;
        this.config.video.textTracks?.removeEventListener?.(
            'change',
            this.placeShown
        );
        if (session.timer !== null) clearTimeout(session.timer);
        session.timer = null;
        const shown = new Set<TextTrack>();
        session.tracks.forEach((entry) => {
            if (entry.track.mode === 'showing') shown.add(entry.track);
            this.unplace(entry);
            // Retired first: the menu re-reads on the mode's `change`.
            retiredTracks.add(entry.track);
            entry.track.mode = 'disabled';
        });
        // Stopped before its list, it says nothing of what showed.
        if (session.listed && !filmEnds) this.shownAtStop = shown;
    }

    private readNext(session: FilmSession): void {
        let pending: Promise<AudioRelaySubtitlesUpdate | null>;
        try {
            pending = session.read(session.token, session.after);
        } catch (error) {
            this.failed(session, error);
            return;
        }
        pending.then(
            (update) => {
                // Stopped, or another film since: the answer is not ours.
                if (this.session !== session) return;
                // Null: the relay closed this session; nothing more to read.
                if (!update) return;
                session.failing = false;
                this.apply(session, update);
                this.schedule(
                    session,
                    session.listed
                        ? FILM_SUBTITLES_READ_INTERVAL_MS
                        : FILM_SUBTITLES_LISTING_INTERVAL_MS
                );
            },
            (error: unknown) => {
                if (this.session === session) this.failed(session, error);
            }
        );
    }

    private failed(session: FilmSession, error: unknown): void {
        if (!session.failing) {
            session.failing = true;
            this.config.warn?.('Film subtitles could not be read', error);
        }
        this.schedule(session, FILM_SUBTITLES_READ_INTERVAL_MS);
    }

    private schedule(session: FilmSession, waitMs: number): void {
        session.timer = setTimeout(() => {
            session.timer = null;
            if (this.session === session) this.readNext(session);
        }, waitMs);
    }

    private apply(
        session: FilmSession,
        update: AudioRelaySubtitlesUpdate
    ): void {
        // A choice that waits for the sound: each read looks again.
        this.choose(session);
        if (Number.isFinite(update.next)) session.after = update.next;
        if (Array.isArray(update.tracks)) {
            // Before `onListed`: the menu reads both at once.
            session.picturesOnly = update.pictureSubtitlesOnly === true;
            this.addTracks(session, update.tracks);
        }
        const lines = Array.isArray(update.cues) ? update.cues : [];
        for (const line of lines) {
            if (!isUsableLine(line)) continue;
            if (session.listed && !session.listed.has(line.track)) continue;
            const key = [
                line.track,
                Math.round(line.startSeconds * 1000),
                Math.round(line.endSeconds * 1000),
                line.text,
            ].join('|');
            if (session.seen.has(key)) continue;
            session.seen.add(key);
            let received = session.lines.get(line.track);
            if (!received) {
                received = [];
                session.lines.set(line.track, received);
            }
            received.push(line);
            const entry = session.tracks.get(line.track);
            if (entry) this.place(session, entry, line);
        }
    }

    private addTracks(
        session: FilmSession,
        tracks: readonly AudioRelaySubtitleTrack[]
    ): void {
        const firstListing = session.listed === null;
        const listed = session.listed ?? new Set<number>();
        session.listed = listed;
        const locale = this.readLocale();
        for (const described of tracks) {
            if (!described || !Number.isInteger(described.index)) continue;
            if (listed.has(described.index)) continue;
            listed.add(described.index);
            const language = filmSubtitleLanguage(described);
            const label = filmSubtitleLabel(described, locale);
            const track = this.takeTrack(label, language);
            if (!track) continue;
            const entry: FilmTrackLines = { track, placed: [], stale: false };
            session.tracks.set(described.index, entry);
            for (const line of session.lines.get(described.index) ?? []) {
                this.place(session, entry, line);
            }
        }
        // Lines of a track the listing does not have are never shown.
        session.lines.forEach((_lines, index) => {
            if (!listed.has(index)) session.lines.delete(index);
        });
        if (!firstListing) return;
        if (!this.showWanted(session)) this.showAgain(session);
        // Once per film, by the setting as it is at the film's first list.
        if (!this.filmChosen) {
            session.choosing = this.config.showCaptions?.() === true;
            this.filmChosen = !session.choosing;
        }
        // Before the menu re-reads: it shows what the setting chose.
        this.choose(session);
        // An empty list adds no track: no `addtrack` tells the menu.
        this.config.onListed?.();
    }

    /**
     * 3R-TEL-SOUS-TITRES-EMBLEE-F5: the line ⚙ chose before the relay (its
     * film index) shows at the first list — over what showed before, and
     * instead of the setting's choice. False: none wanted, or not listed.
     */
    private showWanted(session: FilmSession): boolean {
        const wanted = this.wanted;
        this.wanted = null;
        const entry = wanted === null ? undefined : session.tracks.get(wanted);
        if (!entry) return false;
        this.filmChosen = true;
        // Before it shows: the mode's `change` makes the menu read it.
        chosenTracks.set(this.config.video, entry.track);
        this.show(entry.track);
        return true;
    }

    /** The same film's relay again: what showed at its stop shows again. */
    private showAgain(session: FilmSession): void {
        if (this.shownAtStop.size === 0) return;
        // Never two subtitles: a file loaded meanwhile stays the one shown.
        if (anyTextTrackShows(this.config.video)) return;
        session.tracks.forEach(({ track }) => {
            if (this.shownAtStop.has(track)) this.show(track);
        });
    }

    /**
     * 3R-ST-FILM-PREFERENCE: « show subtitles » on at the film's first list,
     * once the sound playing is known, the film's track in the interface's
     * language that {@link preferredFilmSubtitle} picks shows. Never over a
     * track that shows already; the title's memory comes after and wins.
     */
    private choose(session: FilmSession): void {
        if (!session.choosing) return;
        const sound = playingSoundLanguage(this.config.video);
        if (sound === null) return;
        session.choosing = false;
        this.filmChosen = true;
        if (this.config.showCaptions?.() !== true) return;
        if (this.hasShowingTrack() || anyTextTrackShows(this.config.video)) {
            return;
        }
        const tracks = Array.from(
            session.tracks.values(),
            ({ track }) => track
        );
        const track = preferredFilmSubtitle(tracks, this.readLocale(), sound);
        if (track) this.show(track);
    }

    private show(track: TextTrack): void {
        try {
            track.mode = 'showing';
        } catch (error) {
            this.config.warn?.('A film subtitle could not be shown', error);
        }
    }

    /** A retired track of the same name and language, or a new one. */
    private takeTrack(label: string, language: string): TextTrack | null {
        const video = this.config.video;
        let records = filmTracksByVideo.get(video);
        if (!records) {
            records = [];
            filmTracksByVideo.set(video, records);
        }
        for (const record of records) {
            if (
                record.label === label &&
                record.language === language &&
                retiredTracks.has(record.track)
            ) {
                retiredTracks.delete(record.track);
                // The mode of a track `addTextTrack` just made.
                record.track.mode = 'hidden';
                return record.track;
            }
        }
        try {
            const track = video.addTextTrack('subtitles', label, language);
            records.push({ track, label, language });
            return track;
        } catch {
            return null;
        }
    }

    /** Every line moved: placed again on the track that shows. */
    private placeAll(session: FilmSession): void {
        session.tracks.forEach((entry) => (entry.stale = true));
        this.placeShown();
    }

    /** Every line received of what shows, again from its film seconds. */
    private readonly placeShown = (): void => {
        const session = this.session;
        session?.tracks.forEach((entry, index) => {
            if (!entry.stale || entry.track.mode !== 'showing') return;
            entry.stale = false;
            this.unplace(entry);
            for (const line of session.lines.get(index) ?? []) {
                this.place(session, entry, line);
            }
        });
    };

    private place(
        session: FilmSession,
        entry: FilmTrackLines,
        line: AudioRelaySubtitleCue
    ): void {
        const end = line.endSeconds - session.offsetSeconds + this.delaySeconds;
        // Over before the relay's start (or moved there by the delay): it
        // can never show. One that runs over 0 shows from 0 — the files'
        // negative times (`web-video-external-subtitles.ts`) show the same:
        // nothing stacks at 0.
        if (end <= 0) return;
        const text = this.onlyDialogue ? dialogueOnly(line.text) : line.text;
        // It only described sounds: not drawn at all.
        if (this.onlyDialogue && !text) return;
        const start = Math.max(
            0,
            line.startSeconds - session.offsetSeconds + this.delaySeconds
        );
        try {
            const cue = new session.Cue(start, end, text);
            entry.track.addCue(cue);
            entry.placed.push(cue);
        } catch {
            // A line the runtime refuses costs only itself.
        }
    }

    private unplace(entry: FilmTrackLines): void {
        for (const cue of entry.placed) {
            try {
                entry.track.removeCue(cue);
            } catch {
                // Already off the track.
            }
        }
        entry.placed = [];
    }

    private readLocale(): string {
        return elementLocale(this.config.video);
    }
}

function isUsableLine(
    line: AudioRelaySubtitleCue | null | undefined
): line is AudioRelaySubtitleCue {
    return (
        !!line &&
        Number.isInteger(line.track) &&
        Number.isFinite(line.startSeconds) &&
        Number.isFinite(line.endSeconds) &&
        line.endSeconds > line.startSeconds &&
        typeof line.text === 'string'
    );
}
