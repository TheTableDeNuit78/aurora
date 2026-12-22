/**
 * The tracks of one kind in ffmpeg's listing of a film
 * (`buildAudioRelayProbeArgs`): each with its stream number, its codec, its
 * language and its own title. The film's subtitles (C291 b) and its sounds
 * (C416 A) read them the same way.
 */
import type { AudioRelayAudioTrack } from '@iptvnator/shared/interfaces';

/** One track as ffmpeg listed it. */
export interface ListedTrack {
    readonly stream: number;
    readonly codec: string;
    /** `fre`, `eng`…; '' when the file names none (`und`). */
    readonly language: string;
    /** Its `title` metadata (`SDH`, `VFF`); '' when none. */
    title: string;
}

/** The most sound tracks the phone is given to choose from. */
export const AUDIO_RELAY_MAX_AUDIO_TRACKS = 32;

const ANY_STREAM_LINE = /^\s*Stream #/;
// `      title           : SDH` — up to a lone carriage return, if any.
const TITLE_LINE = /^\s*title\s*:(.*)/i;

/**
 * `  Stream #0:2(fre): Subtitle: subrip (default)`,
 * `  Stream #0:1[0x101](fre): Audio: ac3 ([129][0][0][0] / 0x0081), …`
 */
function trackLine(kind: 'Audio' | 'Subtitle'): RegExp {
    return new RegExp(
        `^(\\s*)Stream #0:(\\d+)(?:\\[[^\\]]*\\])?(?:\\(([^)]*)\\))?: ${kind}: ([A-Za-z0-9_]+)`
    );
}

/** Where the track being read stands in ffmpeg's indented listing. */
interface OpenBlock {
    readonly entry: ListedTrack;
    readonly indent: number;
    /** The indent of its `Metadata:` line; -1 outside of it. */
    metadata: number;
}

/** Reads one line under a track's `Stream` line; false once past it. */
function readUnder(block: OpenBlock, line: string): boolean {
    const indent = line.search(/\S/);
    if (indent < 0) return true;
    if (indent <= block.indent) return false;
    if (line.trim() === 'Metadata:') {
        block.metadata = indent;
        return true;
    }
    if (block.metadata < 0 || indent <= block.metadata) {
        // Another part of the track (`Side data:`): its title is not there.
        block.metadata = -1;
        return true;
    }
    const title = TITLE_LINE.exec(line);
    if (title && !block.entry.title) block.entry.title = title[1].trim();
    return true;
}

/**
 * The film's tracks of `kind`, in the file's order — the order of
 * `-map 0:a:N` and `0:s:N`, whatever order they print in; a track listed
 * under two programs counts once. Null when ffmpeg never opened the film.
 */
export function listedTracks(
    stderr: string,
    kind: 'Audio' | 'Subtitle'
): ListedTrack[] | null {
    if (!/Input #0/.test(stderr)) return null;
    const line = trackLine(kind);
    const listed = new Map<number, ListedTrack>();
    let open: OpenBlock | null = null;
    for (const text of stderr.split(/\r?\n/)) {
        const match = line.exec(text);
        if (match) {
            const stream = Number(match[2]);
            const language = match[3] ?? '';
            const entry = listed.get(stream) ?? {
                stream,
                codec: match[4],
                // `und`: the file names no language.
                language: language === 'und' ? '' : language,
                title: '',
            };
            listed.set(stream, entry);
            open = { entry, indent: match[1].length, metadata: -1 };
        } else if (ANY_STREAM_LINE.test(text)) {
            open = null;
        } else if (open && !readUnder(open, text)) {
            open = null;
        }
    }
    return [...listed.values()].sort((a, b) => a.stream - b.stream);
}

/**
 * C416 A: the sound track a stream's address asks for (`?audio=1`): its
 * place among the film's sound tracks, digits only, below 32; null for
 * anything else — the relay then keeps its own choice.
 */
export function relayAudioTrack(raw: string | null): number | null {
    if (raw === null || !/^\d{1,2}$/.test(raw)) return null;
    const index = Number(raw);
    return index < AUDIO_RELAY_MAX_AUDIO_TRACKS ? index : null;
}

/**
 * C416 A: the sounds a relay's stream plays (`AudioRelaySounds`): the one
 * its address asks for (`?audio=1`), else every one where the relay keeps
 * them all (`everyAudioTrack`), else the film's first.
 */
export function relaySounds(
    params: URLSearchParams,
    every: boolean | undefined
): number | boolean {
    return relayAudioTrack(params.get('audio')) ?? every === true;
}

/** C416 A: the sound tracks an inspection tells; none when ffmpeg failed. */
export function listedAudioTracks(stderr: string): {
    audioTracks: AudioRelayAudioTrack[];
} {
    return { audioTracks: parseAudioRelayAudioTracks(stderr) ?? [] };
}

/**
 * C416 A: the film's sound tracks, each with its place among them — the N
 * of `-map 0:a:N` —, its language and its own title; the first 32. Null when
 * ffmpeg never opened the film.
 */
export function parseAudioRelayAudioTracks(
    stderr: string
): AudioRelayAudioTrack[] | null {
    const listed = listedTracks(stderr, 'Audio');
    if (!listed) return null;
    return listed
        .slice(0, AUDIO_RELAY_MAX_AUDIO_TRACKS)
        .map(({ language, title }, index) => ({ index, language, title }));
}
