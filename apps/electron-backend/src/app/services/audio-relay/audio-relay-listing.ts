import type {
    AudioRelayAudioTrack,
    AudioRelaySubtitleTrack,
} from '@iptvnator/shared/interfaces';
import { buildAudioRelayProbeArgs, isRawTs } from './audio-relay-args';
import {
    type AudioRelayVerdict,
    type AudioRelayVideoSize,
    audioRelayVerdict,
    parseAudioRelayBitRate,
    parseAudioRelayDuration,
    parseAudioRelayProbe,
} from './audio-relay-probe';
import type { RelayRead } from './audio-relay-source';
import { listedSubtitles } from './audio-relay-subtitles';
import { listedAudioTracks } from './audio-relay-track-listing';
import type { RelayProcess, SpawnRelayProcess } from './audio-relay.server';

/**
 * What the track listing found: the verdict, and the film's length.
 * `audio-relay-films.ts` keeps it on the disk: another shape, or a track read
 * another way, raises its `VERSION`.
 */
export interface AudioRelayInspection {
    readonly verdict: AudioRelayVerdict;
    readonly durationSeconds: number | null;
    /** The source's average bit rate, kb/s (a DLNA TV's announced length). */
    readonly bitRateKbps?: number | null;
    /** The picture's codec: an MPEG-TS carries only some as they are. */
    readonly video?: string | null;
    /** Its size, once read (the quality of a film of « Mes fichiers »). */
    readonly videoSize?: AudioRelayVideoSize;
    /** Its subtitle tracks (`filmSubtitles` only), once read. */
    readonly subtitles?: readonly AudioRelaySubtitleTrack[];
    /** No subtitle to show, but others (`listedSubtitles`). */
    readonly pictureSubtitlesOnly?: true;
    /** C416 A: its sound tracks, once read (the phone's menu « Langue »). */
    readonly audioTracks?: readonly AudioRelayAudioTrack[];
    /** Their codecs, in the file's order (5-FILM-SON-RETENU), once read. */
    readonly audioCodecs?: readonly string[];
}

/** What the listing needs of the server that asks for it. */
export interface RelayLister {
    readonly binary: () => string | null;
    readonly spawnProcess: SpawnRelayProcess;
    /** The listings still running, killed at quit. */
    readonly running: Set<RelayProcess>;
    readonly filmSubtitles: boolean;
    readonly timeoutMs: number;
}

/**
 * Lists the source's tracks with one short ffmpeg; `unknown` when they could
 * not be read in time.
 */
export function listRelaySource(
    lister: RelayLister,
    { source, refused }: RelayRead
): Promise<AudioRelayInspection> {
    const binary = lister.binary();
    if (!binary) {
        return Promise.resolve({ verdict: 'unknown', durationSeconds: null });
    }
    return new Promise((resolve) => {
        let stderr = '';
        let settled = false;
        const finish = (verdict: AudioRelayVerdict) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const read = verdict !== 'unknown';
            const probe = read ? parseAudioRelayProbe(stderr) : null;
            // A raw `.ts` says its length by its last seconds alone: refused
            // them, ffmpeg makes one up of what it read (6 s for 60).
            const sized = read && !(isRawTs(source.url) && refused?.());
            resolve({
                verdict,
                durationSeconds: sized ? parseAudioRelayDuration(stderr) : null,
                bitRateKbps: sized ? parseAudioRelayBitRate(stderr) : null,
                video: probe?.video ?? null,
                ...(probe?.videoSize ? { videoSize: probe.videoSize } : {}),
                ...(read && lister.filmSubtitles
                    ? listedSubtitles(stderr)
                    : {}),
                ...(read ? listedAudioTracks(stderr) : {}),
                ...(probe ? { audioCodecs: probe.audio } : {}),
            });
        };
        let child: RelayProcess;
        try {
            child = lister.spawnProcess(
                binary,
                buildAudioRelayProbeArgs(source)
            );
        } catch {
            resolve({ verdict: 'unknown', durationSeconds: null });
            return;
        }
        lister.running.add(child);
        const timer = setTimeout(() => {
            child.kill();
            finish('unknown');
        }, lister.timeoutMs);
        child.stderr?.on('data', (chunk: Buffer) => {
            // The track list comes first; what follows is not needed.
            if (stderr.length < 64_000) stderr += chunk.toString();
        });
        child.once('error', () => {
            lister.running.delete(child);
            finish('unknown');
        });
        child.once('close', () => {
            lister.running.delete(child);
            finish(audioRelayVerdict(parseAudioRelayProbe(stderr)));
        });
    });
}
