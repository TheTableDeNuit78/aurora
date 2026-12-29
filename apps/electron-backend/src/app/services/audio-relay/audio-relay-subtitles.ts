/**
 * A relayed film's own subtitles (C291 b, Hugo, 3 Dec 2026 at 01:10:
 * « pareil pour les sous titres »).
 *
 * Chromium's <video> shows none of an MKV's or an MP4's subtitles. The
 * relay's ffmpeg already reads the film: the same command writes each TEXT
 * subtitle track as WebVTT on a pipe of its own (`pipe:3`, `pipe:4`…), so on
 * the same connection to the provider (+3 ms at start, 16 pipes measured on
 * Windows). The main process keeps the lines per session; the player asks
 * for the new ones every second (`AudioRelayServer.readSubtitles`).
 *
 * Idea 17: a Blu-ray's or a DVD's tracks are pictures; the same command copies
 * them on their pipes, and `audio-relay-picture-shelf` keeps them.
 */
import type { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type {
    AudioRelayPictureSubtitles,
    AudioRelaySubtitleCue,
    AudioRelaySubtitlesUpdate,
    AudioRelaySubtitleTrack,
} from '@iptvnator/shared/interfaces';
import {
    readPicturePipe,
    SubtitlePictureShelf,
} from './audio-relay-picture-shelf';
import { listedTracks } from './audio-relay-track-listing';

/**
 * The subtitle codecs ffmpeg turns into WebVTT. A picture one (PGS, DVD,
 * DVB) asked as WebVTT stops the WHOLE command, picture and sound included
 * (« Subtitle encoding currently only possible from text to text or bitmap
 * to bitmap »): it is copied, or never asked.
 */
const TEXT_SUBTITLE_CODECS = new Set([
    'subrip',
    'srt',
    'ass',
    'ssa',
    'mov_text',
    'webvtt',
    'text',
]);

/** The picture subtitles the player shows (idea 17), by their codec. */
const PICTURE_SUBTITLES: Readonly<
    Record<string, AudioRelayPictureSubtitles | undefined>
> = { hdmv_pgs_subtitle: 'bluray', dvd_subtitle: 'dvd' };

/**
 * Those it cannot (a TV's, a DivX's): named one by one, so a codec this does
 * not know is never called a picture.
 */
const UNSHOWN_PICTURE_CODECS = new Set(['dvb_subtitle', 'xsub']);

/** The most subtitle tracks one relay writes out (16 extra pipes measured). */
export const AUDIO_RELAY_MAX_SUBTITLE_TRACKS = 16;

/** The most lines kept per track; beyond, the new ones are left. */
export const AUDIO_RELAY_MAX_CUES_PER_TRACK = 5000;

/**
 * The film's subtitle tracks from the track listing's stderr
 * (`buildAudioRelayProbeArgs`), each with its place among ALL of them — the N
 * of `-map 0:s:N` —, its language and its own title; the first 16, the text
 * ones first: they take the size and the colour of the settings, and whatever
 * picks « the first in this language » takes them. Null when ffmpeg never
 * opened the film.
 */
export function parseAudioRelaySubtitleTracks(
    stderr: string
): AudioRelaySubtitleTrack[] | null {
    // `0:s:N` counts in the file's track order, whatever order they print in.
    const ordered = listedTracks(stderr, 'Subtitle');
    if (!ordered) return null;
    const texts: AudioRelaySubtitleTrack[] = [];
    const pictures: AudioRelaySubtitleTrack[] = [];
    ordered.forEach(({ codec, language, title }, index) => {
        const picture = PICTURE_SUBTITLES[codec];
        if (picture) pictures.push({ index, language, title, picture });
        else if (TEXT_SUBTITLE_CODECS.has(codec))
            texts.push({ index, language, title });
    });
    return [...texts, ...pictures].slice(0, AUDIO_RELAY_MAX_SUBTITLE_TRACKS);
}

/**
 * What a listing that read the film adds (`AudioRelayInspection`).
 * 3R-MENU-SOUS-TITRES-EN-IMAGE: without a track to show, whether it has
 * others — the menu said « no subtitles » of a film that has some.
 */
export function listedSubtitles(stderr: string): {
    readonly subtitles: AudioRelaySubtitleTrack[];
    readonly pictureSubtitlesOnly?: true;
} {
    const subtitles = parseAudioRelaySubtitleTracks(stderr) ?? [];
    const pictures =
        subtitles.length === 0 &&
        listedTracks(stderr, 'Subtitle')?.some(({ codec }) =>
            UNSHOWN_PICTURE_CODECS.has(codec)
        );
    return pictures ? { subtitles, pictureSubtitlesOnly: true } : { subtitles };
}

/** One line read off a WebVTT pipe, its times on the film's clock. */
export interface WebVttCue {
    readonly startSeconds: number;
    readonly endSeconds: number;
    readonly text: string;
}

// `01:01.005 --> 01:02.005`, `01:00:03.250 --> 01:00:04.000 align:start`
const TIMING_LINE =
    /^((?:\d+:)?\d{2}:\d{2}\.\d{3})[ \t]+-->[ \t]+((?:\d+:)?\d{2}:\d{2}\.\d{3})(?:[ \t]|$)/;
const TIMESTAMP = /^(?:(\d+):)?(\d{2}):(\d{2})\.(\d{3})$/;
const BLANK_LINE = /\n[ \t]*\n/;
/** A block longer than this without a blank line is not WebVTT: dropped. */
const MAX_PENDING_CHARACTERS = 65536;

/** `01:01.005` → 61.005, `01:00:03.250` → 3603.25; null if unreadable. */
function timestampSeconds(stamp: string): number | null {
    const match = TIMESTAMP.exec(stamp);
    if (!match) return null;
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);
    if (minutes > 59 || seconds > 59) return null;
    const hours = Number(match[1] ?? 0);
    const ms =
        ((hours * 60 + minutes) * 60 + seconds) * 1000 + Number(match[4]);
    return ms / 1000;
}

/** A cue block, or null for the header, a NOTE or what cannot be read. */
function parseCueBlock(block: string): WebVttCue | null {
    const lines = block.split('\n');
    while (lines.length > 0 && lines[0].trim() === '') lines.shift();
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
        lines.pop();
    }
    // An identifier may come before the times.
    const at = TIMING_LINE.test(lines[0] ?? '')
        ? 0
        : TIMING_LINE.test(lines[1] ?? '')
          ? 1
          : -1;
    if (at < 0) return null;
    const timing = TIMING_LINE.exec(lines[at]);
    const start = timing ? timestampSeconds(timing[1]) : null;
    const end = timing ? timestampSeconds(timing[2]) : null;
    const text = lines.slice(at + 1).join('\n');
    if (start === null || end === null || end < start || !text.trim()) {
        return null;
    }
    return { startSeconds: start, endSeconds: end, text };
}

function cuesOf(blocks: readonly string[]): WebVttCue[] {
    const cues: WebVttCue[] = [];
    for (const block of blocks) {
        const cue = parseCueBlock(block);
        if (cue) cues.push(cue);
    }
    return cues;
}

/**
 * Reads WebVTT as it comes off a pipe, `\n` or `\r\n`: a block cut between
 * two chunks waits for its end; the `WEBVTT` header and what cannot be read
 * are left out.
 */
export class WebVttCueReader {
    private pending = '';

    /** The cues `chunk` completed (each ends at a blank line). */
    push(chunk: string): WebVttCue[] {
        const all = this.pending + chunk;
        // A CR at the very end may be the first half of a CRLF.
        const held = all.endsWith('\r') ? '\r' : '';
        const text = all
            .slice(0, all.length - held.length)
            .replace(/\r\n?/g, '\n');
        const blocks = text.split(BLANK_LINE);
        const rest = blocks.pop() ?? '';
        this.pending = rest.length > MAX_PENDING_CHARACTERS ? '' : rest + held;
        return cuesOf(blocks);
    }

    /**
     * The cue still waiting, when it is whole: ffmpeg's WebVTT muxer writes
     * the blank line BEFORE each cue, so the last one written would else
     * wait for the next — after a long silence, past its own time. Called
     * once the pipe stays quiet (`-flush_packets 1` writes a cue at once).
     */
    flush(): WebVttCue[] {
        if (!this.pending.endsWith('\n')) return [];
        const cue = parseCueBlock(this.pending);
        if (!cue) return [];
        this.pending = '';
        return [cue];
    }

    /** The pipe ended: its last block. */
    end(): WebVttCue[] {
        const rest = this.pending.replace(/\r\n?/g, '\n');
        this.pending = '';
        return cuesOf([rest]);
    }
}

/** How long a pipe stays quiet before its waiting cue counts as whole. */
const SETTLE_MS = 100;

/**
 * Reads a subtitle pipe to its end, whatever it writes — a full pipe would
 * stop ffmpeg, and the picture with it — and hands each cue to `add`.
 */
export function readSubtitlePipe(
    pipe: Readable,
    add: (cues: readonly WebVttCue[]) => void
): void {
    const reader = new WebVttCueReader();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let ended = false;
    const finish = () => {
        if (ended) return;
        ended = true;
        if (timer !== null) clearTimeout(timer);
        timer = null;
        add(reader.end());
    };
    pipe.setEncoding('utf8');
    pipe.on('data', (chunk: string) => {
        if (ended) return;
        add(reader.push(chunk));
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            add(reader.flush());
        }, SETTLE_MS);
    });
    pipe.once('end', finish);
    pipe.once('close', finish);
    // A broken pipe: the lines read stay, the film goes on.
    pipe.on('error', () => undefined);
}

/**
 * A session's subtitle lines, each kept once: every jump starts ffmpeg
 * again, which writes again the line under way and, after a jump back,
 * every line already read.
 */
export class AudioRelaySubtitleStore {
    private listed: AudioRelaySubtitleTrack[] | null = null;
    private picturesOnly = false;
    private readonly cues: AudioRelaySubtitleCue[] = [];
    private readonly seen = new Set<string>();
    private readonly perTrack = new Map<number, number>();
    /** Idea 17: the lines that are pictures, told in the same log. */
    readonly pictures = new SubtitlePictureShelf(this.cues);

    constructor(
        tracks: readonly AudioRelaySubtitleTrack[] | null = null,
        picturesOnly = false
    ) {
        if (tracks) this.setTracks(tracks, picturesOnly);
    }

    /** Null while they are not known. */
    get tracks(): readonly AudioRelaySubtitleTrack[] | null {
        return this.listed;
    }

    /** `picturesOnly`: none to show, but others (`listedSubtitles`). */
    setTracks(
        tracks: readonly AudioRelaySubtitleTrack[],
        picturesOnly = false
    ): void {
        this.picturesOnly = picturesOnly;
        this.listed = tracks
            .slice(0, AUDIO_RELAY_MAX_SUBTITLE_TRACKS)
            .map(({ index, language, title, picture }) => ({
                index,
                language,
                title,
                ...(picture ? { picture } : {}),
            }));
    }

    add(track: number, cues: readonly WebVttCue[]): void {
        for (const cue of cues) {
            const kept = this.perTrack.get(track) ?? 0;
            if (kept >= AUDIO_RELAY_MAX_CUES_PER_TRACK) return;
            const key = `${track}|${Math.round(cue.startSeconds * 1000)}|${Math.round(cue.endSeconds * 1000)}|${cue.text}`;
            if (this.seen.has(key)) continue;
            this.seen.add(key);
            this.perTrack.set(track, kept + 1);
            this.cues.push({
                track,
                startSeconds: cue.startSeconds,
                endSeconds: cue.endSeconds,
                text: cue.text,
            });
        }
    }

    /** The lines since `after` (a `next` this gave), brought within bounds. */
    read(after: number): AudioRelaySubtitlesUpdate {
        const asked = Number.isNaN(after) ? 0 : Math.floor(after);
        const from = Math.min(Math.max(asked, 0), this.cues.length);
        const update: AudioRelaySubtitlesUpdate = {
            tracks: this.listed
                ? this.listed.map((track) => ({ ...track }))
                : null,
            cues: this.cues.slice(from).map((cue) => ({ ...cue })),
            next: this.cues.length,
        };
        if (this.picturesOnly) update.pictureSubtitlesOnly = true;
        this.pictures.wasRead(update.next);
        return update;
    }
}

/** What the listing gives that this needs (`AudioRelayInspection`). */
interface ListedTracks {
    readonly subtitles?: readonly AudioRelaySubtitleTrack[];
    readonly pictureSubtitlesOnly?: true;
}

/**
 * A relay session's subtitles: its tracks once known, their lines, and the
 * one late listing when the listing at opening could not read the film (an
 * account allowing one connection, still held by the element then).
 */
export class AudioRelaySessionSubtitles {
    readonly store: AudioRelaySubtitleStore;
    private listing: Promise<void> | null = null;
    private turns = 0;

    constructor(
        tracks: readonly AudioRelaySubtitleTrack[] | null | undefined,
        picturesOnly = false
    ) {
        this.store = new AudioRelaySubtitleStore(tracks ?? null, picturesOnly);
    }

    get tracks(): readonly AudioRelaySubtitleTrack[] | null {
        return this.store.tracks;
    }

    /** Lists the tracks ONCE for the session; none when it fails again. */
    listOnce(list: () => Promise<ListedTracks>): Promise<void> {
        this.listing ??= list().then(
            (listed) =>
                this.store.setTracks(
                    listed.subtitles ?? [],
                    listed.pictureSubtitlesOnly
                ),
            () => this.store.setTracks([])
        );
        return this.listing;
    }

    /**
     * Runs `run` once the tracks are listed (`listOnce`). A request closed
     * meanwhile (a jump, the player closed) runs nothing; one no longer
     * current — a newer request waits too, or the session closed — gets a
     * 502. The film starts without subtitles when this listing fails too.
     */
    whenListed(
        list: () => Promise<ListedTracks>,
        response: ServerResponse,
        isOpen: () => boolean,
        run: () => void
    ): void {
        this.turns += 1;
        const turn = this.turns;
        let gone = false;
        response.once('close', () => {
            gone = true;
        });
        this.listOnce(list).then(() => {
            if (gone || response.destroyed) return;
            if (!isOpen() || turn !== this.turns) {
                response.writeHead(502).end();
                return;
            }
            run();
        });
    }

    /**
     * Reads every subtitle pipe of `child` (`pipe:3` is the first track), an
     * ffmpeg that reads the film from `start`.
     */
    readPipes(child: { readonly stdio?: readonly unknown[] }, start = 0): void {
        const addPicture = this.store.pictures.begin(start);
        (this.store.tracks ?? []).forEach((track, place) => {
            const pipe = child.stdio?.[3 + place];
            if (!(pipe instanceof Readable)) return;
            if (track.picture) {
                readPicturePipe(pipe, track.picture, (shown) =>
                    addPicture(track.index, shown)
                );
            } else {
                readSubtitlePipe(pipe, (cues) =>
                    this.store.add(track.index, cues)
                );
            }
        });
    }
}

/**
 * How each track is written. A picture one is copied: nothing to decode, and a
 * damaged one costs only itself (`audio-relay-nut`). NUT takes a Blu-ray's
 * under this name only.
 */
const WEBVTT = { codec: ['-c:s', 'webvtt'], format: 'webvtt' };
const COPIED = {
    bluray: { codec: ['-c:s', 'copy', '-tag:s', 'PGSS'], format: 'nut' },
    dvd: { codec: ['-c:s', 'copy'], format: 'nut' },
};

/** One output per track, in order, on `pipe:3`, `pipe:4`… */
export function subtitleOutputArgs(
    tracks: readonly AudioRelaySubtitleTrack[],
    start: number
): string[] {
    const args: string[] = [];
    tracks.slice(0, AUDIO_RELAY_MAX_SUBTITLE_TRACKS).forEach((track, place) => {
        const { codec, format } = track.picture
            ? COPIED[track.picture]
            : WEBVTT;
        args.push(
            // `?`: a track the file does not have writes nothing, the rest goes on.
            '-map',
            `0:s:${track.index}?`,
            ...codec,
            // `-ss` before `-i` starts the clock at 0: this puts each line
            // back on the FILM's time (without it, ffmpeg placed them wrong).
            '-output_ts_offset',
            String(start),
            // Each line leaves at once, not when 32 kB are written.
            '-flush_packets',
            '1',
            '-f',
            format,
            `pipe:${3 + place}`
        );
    });
    return args;
}
