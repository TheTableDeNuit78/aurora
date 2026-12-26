import { link, lstat, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { requestWithValidatedRedirects } from '../../util/validated-axios';
import {
    SUBTITLE_EXTENSIONS,
    type DownloadSubtitleRequest,
    type WrittenDownloadSubtitle,
} from './download-subtitles-record';

/**
 * 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
 * part fait le faire alors ecrit le dans les md »): subtitles that a provider
 * sends apart from the film (Xtream `get_vod_info` `subtitles`, read by the
 * details page in `vod-subtitles.util.ts`) are written beside the finished
 * file, `Film.fr.srt`, `Film.fr2.srt` for a second French one.
 *
 * Read from the old Aurora (`src/main/downloads/subtitles.ts`), then made
 * better: written only once the film is complete (a cancelled film never
 * leaves a lone subtitle), never over a file that already exists, bounded in
 * time (each, and all together) AND in size, fetched through the same
 * validated redirects as the film, the film's identity headers only sent to
 * the film's own host, and what was written is remembered on the row
 * (`download-subtitles-record.ts`) so « Supprimer du disque » takes it away
 * with the film.
 */

export const DOWNLOAD_SUBTITLE_MAX_BYTES = 2 * 1024 * 1024;
export const DOWNLOAD_SUBTITLE_TIMEOUT_MS = 10_000;
/** All of a film's subtitles together: the film is done, it must not wait. */
export const DOWNLOAD_SUBTITLES_BUDGET_MS = 30_000;

const LANGUAGE_MAX = 8;

/** What the writer needs from the outside world (tests replace it). */
export interface DownloadSubtitleDeps {
    readonly fetchBytes: (
        url: string,
        headers: Record<string, string>,
        unsafeRedirectHeaders: Record<string, string>,
        signal: AbortSignal
    ) => Promise<Buffer | null>;
    readonly writeFile: (file: string, data: Buffer) => Promise<void>;
    readonly link: (from: string, to: string) => Promise<void>;
    readonly rename: (from: string, to: string) => Promise<void>;
    readonly exists: (file: string) => Promise<boolean>;
    readonly unlink: (file: string) => Promise<void>;
    readonly timeoutMs: number;
    readonly budgetMs: number;
    readonly now: () => number;
}

/** A file-safe language tag: `fr`, `pt-br`; `sub` when nothing is left. */
export function subtitleLanguageTag(language: string | null): string {
    const tag = (language ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '')
        .slice(0, LANGUAGE_MAX);
    return tag || 'sub';
}

/** The extension the address names, when it is a subtitle one; `srt` otherwise. */
export function subtitleExtension(url: string): string {
    try {
        const ext = path.posix
            .extname(new URL(url).pathname)
            .slice(1)
            .toLowerCase();
        return SUBTITLE_EXTENSIONS.has(ext) ? ext : 'srt';
    } catch {
        return 'srt';
    }
}

/** Where each subtitle goes beside `videoPath`: `Film.fr.srt`, `Film.fr2.srt`… */
export function plannedSubtitlePaths(
    videoPath: string,
    subtitles: readonly DownloadSubtitleRequest[]
): { readonly subtitle: DownloadSubtitleRequest; readonly path: string }[] {
    const { dir, name } = path.parse(videoPath);
    const count = new Map<string, number>();
    return subtitles.map((subtitle) => {
        const tag = subtitleLanguageTag(subtitle.language);
        const n = (count.get(tag) ?? 0) + 1;
        count.set(tag, n);
        const suffix = n === 1 ? tag : `${tag}${n}`;
        return {
            subtitle,
            path: path.join(
                dir,
                `${name}.${suffix}.${subtitleExtension(subtitle.url)}`
            ),
        };
    });
}

/** The film's headers on its own host; only its User-Agent elsewhere. */
export function subtitleRequestHeaders(
    filmUrl: string,
    subtitleUrl: string,
    filmHeaders: Record<string, string> | undefined
): Record<string, string> {
    const all = filmHeaders ?? {};
    const agent: Record<string, string> = all['User-Agent']
        ? { 'User-Agent': all['User-Agent'] }
        : {};
    try {
        return new URL(filmUrl).host === new URL(subtitleUrl).host
            ? { ...all }
            : agent;
    } catch {
        return agent;
    }
}

async function fetchSubtitleBytes(
    url: string,
    headers: Record<string, string>,
    unsafeRedirectHeaders: Record<string, string>,
    signal: AbortSignal
): Promise<Buffer | null> {
    const response = await requestWithValidatedRedirects<ArrayBuffer>(
        url,
        {
            headers,
            headersForUnsafeRedirect: unsafeRedirectHeaders,
            maxBodyLength: DOWNLOAD_SUBTITLE_MAX_BYTES,
            maxContentLength: DOWNLOAD_SUBTITLE_MAX_BYTES,
            method: 'GET',
            responseType: 'arraybuffer',
            signal,
            timeout: DOWNLOAD_SUBTITLE_TIMEOUT_MS,
            transitional: { clarifyTimeoutError: true },
            validateStatus: (status) => status >= 200 && status < 300,
        },
        { allowPrivateNetworks: true }
    );
    const body = Buffer.from(response.data);
    return body.length > 0 && body.length <= DOWNLOAD_SUBTITLE_MAX_BYTES
        ? body
        : null;
}

export const defaultDownloadSubtitleDeps: DownloadSubtitleDeps = {
    fetchBytes: fetchSubtitleBytes,
    // `wx`: a `.part` already there is somebody else's, never truncated.
    writeFile: (file, data) => writeFile(file, data, { flag: 'wx' }),
    link: (from, to) => link(from, to),
    rename: (from, to) => rename(from, to),
    exists: (file) =>
        lstat(file).then(
            () => true,
            (error: NodeJS.ErrnoException) =>
                error.code === 'ENOENT' ? false : Promise.reject(error)
        ),
    unlink: (file) => unlink(file),
    timeoutMs: DOWNLOAD_SUBTITLE_TIMEOUT_MS,
    budgetMs: DOWNLOAD_SUBTITLES_BUDGET_MS,
    now: () => Date.now(),
};

/** Puts `part` at `target` unless `target` exists; true when it went there. */
async function placeWithoutOverwrite(
    part: string,
    target: string,
    deps: DownloadSubtitleDeps
): Promise<boolean> {
    try {
        // A hard link fails with EEXIST instead of replacing: never over a
        // file of Hugo's, even one that appears between check and write.
        await deps.link(part, target);
        return true;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
        // A disk without hard links (FAT, exFAT, some shares): checked, then
        // renamed — the window between the two is a few microseconds.
        if (await deps.exists(target)) return false;
        await deps.rename(part, target);
        return true;
    }
}

/**
 * Writes each subtitle beside the finished `videoPath`, one after the other,
 * each bounded in time and size, all of them within the budget; an empty,
 * failed, oversized or already present one is skipped. Never throws. Returns
 * what it wrote.
 */
export async function writeDownloadSubtitles(
    videoPath: string,
    subtitles: readonly DownloadSubtitleRequest[],
    film: { readonly url: string; readonly headers?: Record<string, string> },
    deps: DownloadSubtitleDeps = defaultDownloadSubtitleDeps
): Promise<WrittenDownloadSubtitle[]> {
    const written: WrittenDownloadSubtitle[] = [];
    const deadline = deps.now() + deps.budgetMs;
    for (const { subtitle, path: target } of plannedSubtitlePaths(
        videoPath,
        subtitles
    )) {
        const left = deadline - deps.now();
        if (left <= 0) {
            console.warn(
                `[Downloads] Subtitles of ${path.basename(videoPath)}: out of time, the rest skipped`
            );
            break;
        }
        const part = `${target}.part`;
        const controller = new AbortController();
        const timer = setTimeout(
            () => controller.abort(),
            Math.min(deps.timeoutMs, left)
        );
        let partWritten = false;
        try {
            if (await deps.exists(target)) continue;
            const headers = subtitleRequestHeaders(
                film.url,
                subtitle.url,
                film.headers
            );
            const agent: Record<string, string> = headers['User-Agent']
                ? { 'User-Agent': headers['User-Agent'] }
                : {};
            const body = await deps.fetchBytes(
                subtitle.url,
                headers,
                agent,
                controller.signal
            );
            if (!body || controller.signal.aborted) continue;
            await deps.writeFile(part, body);
            partWritten = true;
            if (await placeWithoutOverwrite(part, target, deps)) {
                written.push({ path: target, bytes: body.length });
            }
        } catch (error) {
            console.warn(
                `[Downloads] Subtitle skipped for ${path.basename(videoPath)}:`,
                (error as Error)?.message ?? String(error)
            );
        } finally {
            clearTimeout(timer);
            // Only our own `.part`: one already there (`wx` refused it) is
            // somebody else's.
            if (partWritten) await deps.unlink(part).catch(() => undefined);
        }
    }
    return written;
}
