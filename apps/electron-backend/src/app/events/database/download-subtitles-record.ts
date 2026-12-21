import path from 'node:path';

/**
 * 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17): what a download row keeps
 * of a film's subtitles — those asked for with the download, then those
 * written beside the film — and how « Supprimer du disque » takes the
 * written ones away with it. The writer is `download-subtitles.ts`.
 */

export const DOWNLOAD_SUBTITLES_MAX = 16;
export const DOWNLOAD_SUBTITLE_URL_MAX = 2048;
export const SUBTITLE_EXTENSIONS: ReadonlySet<string> = new Set([
    'srt',
    'vtt',
    'ass',
    'ssa',
    'sub',
]);
const LANGUAGE_TEXT_MAX = 64;

export interface DownloadSubtitleRequest {
    readonly language: string | null;
    readonly url: string;
}

/** A subtitle written beside a film, with the size it had then. */
export interface WrittenDownloadSubtitle {
    readonly path: string;
    readonly bytes: number;
}

/** What a download row keeps: the subtitles asked for, then those written. */
export interface DownloadSubtitlesRecord {
    readonly requested: readonly DownloadSubtitleRequest[];
    readonly written: readonly WrittenDownloadSubtitle[];
}

function httpUrl(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const raw = value.trim();
    if (!raw || raw.length > DOWNLOAD_SUBTITLE_URL_MAX) return null;
    try {
        const url = new URL(raw);
        return url.protocol === 'http:' || url.protocol === 'https:'
            ? url.toString()
            : null;
    } catch {
        return null;
    }
}

function languageText(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim().slice(0, LANGUAGE_TEXT_MAX)
        : null;
}

/**
 * The renderer's list, untrusted: http(s) addresses only, each once, at most
 * {@link DOWNLOAD_SUBTITLES_MAX}; anything else is dropped (never thrown: a
 * bad subtitle must not stop the film).
 */
export function normalizeDownloadSubtitles(
    value: unknown
): DownloadSubtitleRequest[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const result: DownloadSubtitleRequest[] = [];
    for (const entry of value) {
        if (result.length >= DOWNLOAD_SUBTITLES_MAX) break;
        if (!entry || typeof entry !== 'object') continue;
        const record = entry as Record<string, unknown>;
        const url = httpUrl(record['url']);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        result.push({ language: languageText(record['language']), url });
    }
    return result;
}

/** The row's column, read strictly: anything malformed is left out. */
export function decodeDownloadSubtitles(
    value: string | null | undefined
): DownloadSubtitlesRecord {
    const empty: DownloadSubtitlesRecord = { requested: [], written: [] };
    if (!value) return empty;
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        return empty;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return empty;
    }
    const record = parsed as Record<string, unknown>;
    const written: WrittenDownloadSubtitle[] = [];
    const listed = Array.isArray(record['written']) ? record['written'] : [];
    for (const entry of listed.slice(0, DOWNLOAD_SUBTITLES_MAX)) {
        const item =
            entry && typeof entry === 'object'
                ? (entry as Record<string, unknown>)
                : null;
        const file = item?.['path'];
        const bytes = item?.['bytes'];
        if (
            typeof file === 'string' &&
            file !== '' &&
            typeof bytes === 'number' &&
            Number.isSafeInteger(bytes) &&
            bytes > 0
        ) {
            written.push({ path: file, bytes });
        }
    }
    return {
        requested: normalizeDownloadSubtitles(record['requested']),
        written,
    };
}

/** The column's text; null when there is nothing to keep. */
export function encodeDownloadSubtitles(
    record: DownloadSubtitlesRecord
): string | null {
    if (!record.requested.length && !record.written.length) return null;
    return JSON.stringify({
        requested: record.requested,
        written: record.written,
    });
}

/**
 * True when `candidate` has the shape the writer gives a subtitle of
 * `videoPath`: the same folder, `<film>.<tag>.<ext>`. Nothing else is ever
 * deleted with the film, whatever a row says.
 */
export function isSubtitleBesideFilm(
    videoPath: string,
    candidate: string
): boolean {
    const film = path.parse(videoPath);
    const sub = path.parse(candidate);
    if (path.resolve(sub.dir) !== path.resolve(film.dir)) return false;
    if (!SUBTITLE_EXTENSIONS.has(sub.ext.slice(1).toLowerCase())) return false;
    const prefix = `${film.name}.`;
    if (!sub.name.startsWith(prefix)) return false;
    return /^[a-z0-9_-]{1,8}\d*$/.test(sub.name.slice(prefix.length));
}

/** What removing a written subtitle needs (tests replace it). */
export interface SubtitleRemovalDeps {
    readonly lstat: (path: string) => Promise<{
        isFile(): boolean;
        isSymbolicLink(): boolean;
        size: number;
    }>;
    readonly unlink: (path: string) => Promise<void>;
    readonly timeoutMs: number;
}

/**
 * After the film left the disk: each subtitle written for it goes too, when
 * it is still ours — beside the film under its name, a plain file of the size
 * written (one replaced since is somebody else's). Each delete is bounded;
 * nothing throws. Returns how many went.
 */
export async function removeWrittenSubtitles(
    videoPath: string,
    written: readonly WrittenDownloadSubtitle[],
    deps: SubtitleRemovalDeps
): Promise<number> {
    let removed = 0;
    for (const subtitle of written) {
        if (!isSubtitleBesideFilm(videoPath, subtitle.path)) continue;
        let deadline: ReturnType<typeof setTimeout> | undefined;
        try {
            const stats = await deps.lstat(subtitle.path);
            if (
                stats.isSymbolicLink() ||
                !stats.isFile() ||
                stats.size !== subtitle.bytes
            ) {
                continue;
            }
            const gone = await Promise.race([
                deps.unlink(subtitle.path).then(
                    () => true,
                    () => false
                ),
                new Promise<false>((resolve) => {
                    deadline = setTimeout(() => resolve(false), deps.timeoutMs);
                }),
            ]);
            if (gone) removed += 1;
        } catch {
            // Absent or unreadable: nothing of ours to take away.
        } finally {
            if (deadline !== undefined) clearTimeout(deadline);
        }
    }
    return removed;
}
