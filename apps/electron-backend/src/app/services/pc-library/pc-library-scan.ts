import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, join, parse, resolve } from 'node:path';
import {
    episodeInName,
    isSameTitle,
    isSeasonOnly,
    seasonOfFolder,
    titleInName,
    tmdbIdInName,
} from './pc-library-names';
import { type NfoFacts, readNfoFile } from './pc-library-nfo';
import { IGNORE_MARK, isFilmFile, isSkippedFolder } from './pc-library-skips';
import { subtitlesByVideo, type SubtitleOnDisk } from './pc-library-subtitles';

/** A film or an episode of his disk. Its places never leave this process. */
export interface FileOnDisk {
    /**
     * Its name and its size: the same once the disk changes its letter, or
     * the file its folder.
     */
    readonly id: string;
    readonly path: string;
    readonly kind: 'film' | 'episode';
    /** '' for an episode known by its number alone. */
    readonly title: string;
    /** The film's, or the series'. */
    readonly year?: number;
    readonly seriesTitle?: string;
    readonly season?: number;
    readonly episode?: number;
    /** The film's, or the series': never the episode's own. */
    readonly tmdbId?: number;
    readonly sizeBytes: number;
    readonly modifiedAt: number;
    /** The film's, or the series'. */
    readonly posterPath?: string;
    readonly subtitles: readonly SubtitleOnDisk[];
}

export interface DiskReading {
    /** The newest first. */
    readonly files: readonly FileOnDisk[];
    /**
     * Unplugged, or gone, even on the way: what they held is not known to be
     * lost, and `files` may have a part of it.
     */
    readonly missingRoots: readonly string[];
}

export interface ScanOptions {
    /** A download of Aurora, which has its own page. */
    readonly isOwn: (path: string) => boolean;
}

/**
 * No film is that small: a clip, a game's scene, or the TypeScript a `.ts`
 * also is. A name that says its episode is believed at any size.
 */
const SMALLEST_FILM_BYTES = 10 * 1024 * 1024;

const PICTURES = ['.jpg', '.jpeg', '.png', '.webp'];
const FOLDER_POSTERS = ['poster', 'folder', 'cover', 'movie'];

/** What a folder tells of those inside it. */
interface Around {
    readonly show?: NfoFacts;
    readonly poster?: string;
}

/** One video, with all its folder says of it. */
interface Found {
    readonly name: string;
    readonly dir: string;
    /** The files beside it: lower case, then as written. */
    readonly beside: ReadonlyMap<string, string>;
    /** The only film of its folder, which then speaks of it. */
    readonly alone: boolean;
    readonly subtitles: readonly SubtitleOnDisk[];
    readonly around: Around;
}

/**
 * The films and episodes of these folders, read and never touched. A folder's
 * list answers for its posters, subtitles and `.nfo`: the disk is asked once
 * by folder and once by video.
 */
export async function scanPcLibrary(
    roots: readonly string[],
    { isOwn }: ScanOptions
): Promise<DiskReading> {
    const files = new Map<string, FileOnDisk>();
    const read = new Set<string>();
    const missingRoots: string[] = [];

    const walk = async (dir: string, above: Around): Promise<boolean> => {
        const key = dir.toLowerCase();
        if (read.has(key)) return true;
        let entries: Dirent[];
        try {
            entries = await readdir(dir, { withFileTypes: true });
        } catch {
            return false;
        }
        read.add(key);
        const beside = new Map(
            entries
                .filter((entry) => entry.isFile())
                .map(({ name }) => [name.toLowerCase(), name])
        );
        if (beside.has(IGNORE_MARK)) return true;
        const around = await whatItSays(dir, beside, above);
        const videos = [...beside.values()].filter(
            (name) => isFilmFile(name) && !isOwn(join(dir, name))
        );
        const subtitles = subtitlesByVideo(dir, videos, beside);
        for (const name of videos) {
            const file = await fileOnDisk({
                around,
                beside,
                dir,
                name,
                alone: videos.length === 1,
                subtitles: subtitles.get(name) ?? [],
            });
            // Two copies of one file are one film: the first found.
            if (file && !files.has(file.id)) files.set(file.id, file);
        }
        // A link is neither: what it leads to may lead back here.
        for (const entry of entries) {
            if (entry.isDirectory() && !isSkippedFolder(entry.name)) {
                await walk(join(dir, entry.name), around);
            }
        }
        return true;
    };

    // The outer one first: a folder chosen twice is read as part of it.
    for (const root of [...roots].sort((a, b) => a.length - b.length)) {
        const read = await walk(resolve(root), {});
        // Asked again at the end: unplugged on the way, it gave only a part.
        if (!read || !(await isThere(root))) missingRoots.push(root);
    }
    return {
        files: [...files.values()].sort((a, b) => b.modifiedAt - a.modifiedAt),
        missingRoots,
    };
}

const isThere = (path: string): Promise<boolean> =>
    stat(resolve(path)).then(
        () => true,
        () => false
    );

/** A series' folder speaks for its seasons too. */
async function whatItSays(
    dir: string,
    beside: ReadonlyMap<string, string>,
    above: Around
): Promise<Around> {
    const nfo = beside.get('tvshow.nfo');
    const show = nfo ? await readNfoFile(join(dir, nfo)) : above.show;
    const ofSeries = !!above.show || isSeasonOnly(basename(dir));
    const poster =
        pictureOf(dir, beside, FOLDER_POSTERS) ??
        (ofSeries ? above.poster : undefined);
    return { ...(show ? { show } : {}), ...(poster ? { poster } : {}) };
}

function pictureOf(
    dir: string,
    beside: ReadonlyMap<string, string>,
    names: readonly string[]
): string | undefined {
    for (const name of names) {
        for (const extension of PICTURES) {
            const picture = beside.get(`${name}${extension}`.toLowerCase());
            if (picture) return join(dir, picture);
        }
    }
    return undefined;
}

async function fileOnDisk(found: Found): Promise<FileOnDisk | null> {
    const { alone, beside, dir, name, subtitles } = found;
    const path = join(dir, name);
    const file = await stat(path).catch(() => null);
    if (!file || file.size === 0) return null;
    const base = parse(name).name;
    const nfoName =
        beside.get(`${base}.nfo`.toLowerCase()) ??
        (alone ? beside.get('movie.nfo') : undefined);
    const nfo = nfoName ? await readNfoFile(join(dir, nfoName)) : {};
    const said =
        (nfo.kind === 'film' ? null : episodeOf(found, base, nfo)) ??
        filmOf(found, base, nfo);
    const named = said.kind === 'episode' || nfo.kind !== undefined;
    if (!named && file.size < SMALLEST_FILM_BYTES) return null;
    return {
        ...said,
        id: createHash('sha256')
            .update(`${name.toLowerCase()}|${file.size}`)
            .digest('hex')
            .slice(0, 20),
        modifiedAt: file.mtimeMs,
        path,
        sizeBytes: file.size,
        subtitles,
    };
}

type Said = Omit<
    FileOnDisk,
    'id' | 'modifiedAt' | 'path' | 'sizeBytes' | 'subtitles'
>;

function episodeOf(
    { around, dir }: Found,
    base: string,
    nfo: NfoFacts
): Said | null {
    const folders = [basename(dir), basename(dirname(dir))];
    const named = episodeInName(base, folders);
    const season = nfo.season ?? named?.season;
    const episode = nfo.episode ?? named?.episode;
    if (season === undefined || episode === undefined) return null;
    const { show } = around;
    const seriesFolder = isSeasonOnly(folders[0]) ? folders[1] : folders[0];
    const seriesTitle =
        show?.title ??
        nfo.seriesTitle ??
        named?.seriesTitle ??
        titleInName(seriesFolder || base).title;
    // Not the picture of a folder where anything lands.
    const poster =
        show ||
        seasonOfFolder(folders[0]) !== null ||
        isSameTitle(titleInName(seriesFolder).title, seriesTitle)
            ? around.poster
            : undefined;
    const year = show?.year ?? named?.year;
    const tmdbId =
        show?.tmdbId ??
        (nfo.kind === 'series' ? nfo.tmdbId : undefined) ??
        tmdbIdInName(seriesFolder);
    return {
        episode,
        kind: 'episode',
        season,
        seriesTitle,
        title:
            (nfo.kind === 'episode' ? nfo.title : undefined) ??
            named?.title ??
            '',
        ...(year ? { year } : {}),
        ...(tmdbId ? { tmdbId } : {}),
        ...(poster ? { posterPath: poster } : {}),
    };
}

function filmOf(
    { alone, around, beside, dir }: Found,
    base: string,
    nfo: NfoFacts
): Said {
    const own = titleInName(base);
    const folder = alone ? titleInName(basename(dir)) : null;
    // « Dune.2021.1080p/abc123.mkv »: the folder knows better.
    const named = folder?.release && folder.year && !own.year ? folder : own;
    const year = nfo.year ?? named.year;
    const tmdbId =
        (nfo.kind === 'film' ? nfo.tmdbId : undefined) ??
        tmdbIdInName(base) ??
        (alone ? tmdbIdInName(basename(dir)) : undefined);
    const posterPath =
        pictureOf(dir, beside, [`${base}-poster`, base]) ??
        // Never one picture for all the films of a folder.
        (alone ? around.poster : undefined);
    return {
        kind: 'film',
        title: (nfo.kind === 'film' ? nfo.title : undefined) ?? named.title,
        ...(year ? { year } : {}),
        ...(tmdbId ? { tmdbId } : {}),
        ...(posterPath ? { posterPath } : {}),
    };
}
