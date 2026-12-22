import type {
    AudioRelaySubtitleCue,
    AudioRelaySubtitleTrack,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import { languageName, languageTag } from './web-video-native-audio-tracks';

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
}

/** Wait between the answer of a read and the next read. */
export const FILM_SUBTITLES_READ_INTERVAL_MS = 1000;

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

/** Titles that name no track: a muxer's handler, a numbered placeholder. */
const GENERIC_TITLE =
    /handler?$|^(?:subtitles?|subs?|captions?|track|piste|sous-titres?)(?: ?(?:track|piste))? ?\d*$/i;

interface FilmTrackLines {
    readonly track: TextTrack;
    /** The cues on the track now, to take off at a jump or at the end. */
    placed: VTTCue[];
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
    /** By the film's track index. */
    readonly tracks: Map<number, FilmTrackLines>;
    /** Every line received, by track index, in the order it came. */
    readonly lines: Map<number, AudioRelaySubtitleCue[]>;
    /** The lines already received, so one sent twice is shown once. */
    readonly seen: Set<string>;
}

export class WebVideoFilmSubtitles {
    private session: FilmSession | null = null;

    constructor(private readonly config: WebVideoFilmSubtitlesConfig) {}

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
            tracks: new Map(),
            lines: new Map(),
            seen: new Set(),
        };
        this.session = session;
        this.readNext(session);
    }

    /** The relay restarted at another film second: every line moves. */
    setOffset(offsetSeconds: number): void {
        const session = this.session;
        if (!session || !Number.isFinite(offsetSeconds)) return;
        session.offsetSeconds = offsetSeconds;
        session.tracks.forEach((entry, index) => {
            this.unplace(entry);
            for (const line of session.lines.get(index) ?? []) {
                this.place(session, entry, line);
            }
        });
    }

    /** The relay stopped: no more reads, and its tracks leave the menu. */
    stop(): void {
        const session = this.session;
        this.session = null;
        if (!session) return;
        if (session.timer !== null) clearTimeout(session.timer);
        session.timer = null;
        session.tracks.forEach((entry) => {
            this.unplace(entry);
            // Retired first: the menu re-reads on the mode's `change`.
            retiredTracks.add(entry.track);
            entry.track.mode = 'disabled';
        });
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
                this.schedule(session);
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
        this.schedule(session);
    }

    private schedule(session: FilmSession): void {
        session.timer = setTimeout(() => {
            session.timer = null;
            if (this.session === session) this.readNext(session);
        }, FILM_SUBTITLES_READ_INTERVAL_MS);
    }

    private apply(
        session: FilmSession,
        update: AudioRelaySubtitlesUpdate
    ): void {
        if (Number.isFinite(update.next)) session.after = update.next;
        if (Array.isArray(update.tracks)) {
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
        const listed = session.listed ?? new Set<number>();
        session.listed = listed;
        const locale = this.readLocale();
        for (const described of tracks) {
            if (!described || !Number.isInteger(described.index)) continue;
            if (listed.has(described.index)) continue;
            listed.add(described.index);
            const raw = textOf(described.language).trim();
            const language = languageTag(raw);
            const label = filmTrackLabel(
                raw,
                textOf(described.title).trim(),
                language,
                locale
            );
            const track = this.takeTrack(label, language);
            if (!track) continue;
            const entry: FilmTrackLines = { track, placed: [] };
            session.tracks.set(described.index, entry);
            for (const line of session.lines.get(described.index) ?? []) {
                this.place(session, entry, line);
            }
        }
        // Lines of a track the listing does not have are never shown.
        session.lines.forEach((_lines, index) => {
            if (!listed.has(index)) session.lines.delete(index);
        });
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

    private place(
        session: FilmSession,
        entry: FilmTrackLines,
        line: AudioRelaySubtitleCue
    ): void {
        const end = line.endSeconds - session.offsetSeconds;
        // Over before the relay's start: it can never show.
        if (end <= 0) return;
        const start = Math.max(0, line.startSeconds - session.offsetSeconds);
        try {
            const cue = new session.Cue(start, end, line.text);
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

    /** The app keeps `<html lang>` on its interface language. */
    private readLocale(): string {
        try {
            return (
                this.config.video.ownerDocument.documentElement.lang.trim() ||
                'en'
            );
        } catch {
            return 'en';
        }
    }
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value : '';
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

/**
 * The menu line of a film track, by the audio menu's rule: its language in
 * the interface's words (« Français »), with its own title when that says
 * more (« Anglais · SDH »).
 */
function filmTrackLabel(
    raw: string,
    title: string,
    tag: string,
    locale: string
): string {
    const name = tag ? languageName(tag, locale) : '';
    const own = ownTitle(title, raw, tag, locale);
    if (name && own) {
        return own.toLowerCase().includes(name.toLowerCase())
            ? own
            : `${name} · ${own}`;
    }
    return name || own || (tag ? raw : '');
}

/** The track's title, unless it is generic or only names its language. */
function ownTitle(
    title: string,
    raw: string,
    tag: string,
    locale: string
): string {
    if (!title || GENERIC_TITLE.test(title)) return '';
    if (!tag) return title;
    const lower = title.toLowerCase();
    const base = tag.split('-')[0] ?? '';
    const namesLanguage =
        lower === raw.toLowerCase() ||
        lower === tag.toLowerCase() ||
        lower === base ||
        [locale, 'en', base].some(
            (names) => languageName(tag, names).toLowerCase() === lower
        );
    return namesLanguage ? '' : title;
}
