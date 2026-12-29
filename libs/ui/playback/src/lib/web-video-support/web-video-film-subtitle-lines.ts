import type { AudioRelaySubtitleCue } from '@iptvnator/shared/interfaces';

/** One line, however often it is sent; a picture keeps its number. */
export function lineKey(line: AudioRelaySubtitleCue): string {
    if (line.picture) return `${line.track}|#${line.picture.id}`;
    return [
        line.track,
        Math.round(line.startSeconds * 1000),
        Math.round(line.endSeconds * 1000),
        line.text,
    ].join('|');
}

/** A line the relay sent whole: a track, two times in order, a text. */
export function isUsableLine(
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
