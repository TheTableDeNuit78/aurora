import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import type { SoundTrack } from '@iptvnator/shared/interfaces';
import { requestWithValidatedRedirects } from '../util/validated-axios';
import { parseAudioRelayAudioTracks } from './audio-relay/audio-relay-track-listing';
import { mp4BoxAt, mp4SoundTracks } from './mp4-sound-tracks';

/**
 * Every sound track of a film or an episode, from the first bytes of its own
 * file (Hugo, 20 Dec 2026 at 01:21: « juste regarde sans ecoute la piste »):
 * nothing is played, nothing is kept. On his provider, 712 of 740 titles were
 * read so, half of them in less than 560 ms.
 */

/**
 * What an MKV's or a TS's header fits in: 510 files of 516; the six others
 * have a cover or fonts first.
 */
export const SOUND_TRACKS_BYTES = [160_000, 1_500_000, 8_000_000] as const;
/** An MP4's index; the longest of the 196 read: 11.4 MB. */
const MP4_INDEX_MAX_BYTES = 40_000_000;
/** The boxes before an MP4's index: `ftyp`, `free`, `mdat`… */
const MP4_MAX_BOXES = 12;
const RANGE_TIMEOUT_MS = 30_000;
const LISTING_TIMEOUT_MS = 15_000;

export interface SoundTracksFile {
    /** The bytes `from` to `to`, both included; fewer at the file's end. */
    readonly bytes: (
        from: number,
        to: number,
        signal: AbortSignal
    ) => Promise<Buffer>;
    /** What ffmpeg says of a file that starts with these bytes. */
    readonly listing: (bytes: Buffer, signal: AbortSignal) => Promise<string>;
}

/** Throws when the file lists no sound track: it was not read. */
export async function readSoundTracks(
    file: SoundTracksFile,
    signal: AbortSignal
): Promise<readonly SoundTrack[]> {
    let start: Buffer | null = null;
    for (const size of SOUND_TRACKS_BYTES) {
        const bytes = await file.bytes(0, size - 1, signal);
        start ??= bytes;
        if (mp4BoxAt(start, 0)?.type === 'ftyp')
            return listed(await mp4Tracks(file, start, signal));
        const tracks = parseAudioRelayAudioTracks(
            await file.listing(bytes, signal)
        );
        if (tracks?.length) return tracks;
        // The whole file was there: more bytes say nothing more.
        if (bytes.length < size) break;
    }
    return listed([]);
}

function listed(tracks: readonly SoundTrack[]): readonly SoundTrack[] {
    if (tracks.length === 0) throw new Error('No sound track listed');
    return tracks;
}

/** From box to box up to the index, wherever it is, then the index whole. */
async function mp4Tracks(
    file: SoundTracksFile,
    start: Buffer,
    signal: AbortSignal
): Promise<SoundTrack[]> {
    let at = 0;
    for (let boxes = 0; boxes < MP4_MAX_BOXES; boxes++) {
        const header =
            at + 16 <= start.length
                ? start.subarray(at, at + 16)
                : await file.bytes(at, at + 15, signal);
        const box = mp4BoxAt(header, 0);
        if (!box) break;
        const end = at + box.end;
        if (box.type === 'moov') {
            if (box.end > MP4_INDEX_MAX_BYTES) break;
            return mp4SoundTracks(
                end <= start.length
                    ? start.subarray(at, end)
                    : await file.bytes(at, end - 1, signal)
            );
        }
        at = end;
    }
    return [];
}

/** The provider's file at `url`, one connection per range, closed at once. */
export function remoteSoundTracksFile(
    url: string,
    userAgent: string,
    ffmpeg: string
): SoundTracksFile {
    return {
        bytes: (from, to, signal) => rangeOf(url, userAgent, from, to, signal),
        listing: (bytes, signal) => ffmpegListing(ffmpeg, bytes, signal),
    };
}

async function rangeOf(
    url: string,
    userAgent: string,
    from: number,
    to: number,
    signal: AbortSignal
): Promise<Buffer> {
    const wanted = to - from + 1;
    let body: Readable | undefined;
    try {
        const response = await requestWithValidatedRedirects<Readable>(
            url,
            {
                method: 'GET',
                headers: {
                    'User-Agent': userAgent,
                    'Accept-Encoding': 'identity',
                    Range: `bytes=${from}-${to}`,
                },
                responseType: 'stream',
                signal: AbortSignal.any([
                    signal,
                    AbortSignal.timeout(RANGE_TIMEOUT_MS),
                ]),
                // Judged below: axios leaves a refused body open, and a whole
                // film would hold the account's place.
                validateStatus: () => true,
            },
            { allowPrivateNetworks: true }
        );
        body = response.data;
        // A server that ignores the range gives the file from its start:
        // right for the first bytes only.
        if (response.status !== 206 && (from > 0 || response.status !== 200))
            throw new Error(`Range refused (${response.status})`);
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of body) {
            chunks.push(chunk as Buffer);
            length += (chunk as Buffer).length;
            if (length >= wanted) break;
        }
        return Buffer.concat(chunks).subarray(0, wanted);
    } finally {
        // The account's place is given back now, not at the file's end.
        body?.destroy();
    }
}

/**
 * ffmpeg's listing of these bytes, given through its standard input: never
 * the address, which holds the account.
 */
export function ffmpegListing(
    ffmpeg: string,
    bytes: Buffer,
    signal: AbortSignal
): Promise<string> {
    return new Promise((resolve, reject) => {
        const child = spawn(
            ffmpeg,
            [
                '-hide_banner',
                '-probesize',
                String(bytes.length),
                '-i',
                'pipe:0',
            ],
            {
                windowsHide: true,
                stdio: ['pipe', 'ignore', 'pipe'],
                timeout: LISTING_TIMEOUT_MS,
                signal,
            }
        );
        let said = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (text: string) => {
            said += text;
        });
        child.on('error', reject);
        // Without an output file it always ends in an error: what it listed
        // before is the answer.
        child.on('close', () => resolve(said));
        // It may stop reading before the last byte.
        child.stdin.on('error', () => undefined);
        child.stdin.end(bytes);
    });
}
