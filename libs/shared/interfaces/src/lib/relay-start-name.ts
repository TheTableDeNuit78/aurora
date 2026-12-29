/**
 * 5-REPRISE-RELAYEE-IMAGE-CLE-F3: the film's second a relayed stream really
 * starts at, said by the name of its picture track. Asked to start near a
 * second (`&near=1`), the relay starts on the keyframe before it, which only
 * ffmpeg finds. Chromium gives that name in `video.videoTracks` with the
 * metadata: no other request, and never the second of another stream.
 */
const PREFIX = 'aurora-start:';

/** The name while that second is not known: as long as the one saying it. */
export const RELAY_START_UNKNOWN = `${PREFIX}----------`;

export function relayStartName(seconds: number): string {
    return PREFIX + Math.max(0, seconds).toFixed(3).padStart(10, '0');
}

/** The second a track's name says; null: it says none. */
export function readRelayStartName(
    name: string | null | undefined
): number | null {
    const said = /^aurora-start:(\d{6}\.\d{3})$/.exec(name ?? '')?.[1];
    return said === undefined ? null : Number(said);
}
