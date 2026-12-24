import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
    DownloadMetadataSnapshot,
    ElectronBridgeDownloadStatus,
} from '@iptvnator/shared/interfaces';
import { app, net, session } from 'electron';
import { pictureAddress } from '../../services/moved-pictures';
import { requestWithValidatedRedirects } from '../../util/validated-axios';
import { broadcastDownloadUpdate } from './download-broadcast';

/**
 * Idea 138 (Hugo's pick, 23 Dec 2026): « hors ligne, tes films téléchargés
 * gardent leur affiche au lieu d'une case vide ». The pictures of the finished
 * downloads are kept in a folder of the app, never in his films' folder, one
 * file per address: the episodes of a series share theirs.
 *
 * Reading the list is the only trigger, so a download that ends, the ones that
 * were there before and a sheet whose addresses changed all go the same way.
 * The list never waits for the network: it says which pictures are here, and a
 * pass a few seconds later fetches the missing ones, one after the other, then
 * asks the page to read the list again. Nothing missing, nothing planned.
 */
const FOLDER = 'download-artwork';
/** Ours only: a file somebody else put there is neither read nor erased. */
const KEPT_FILE = /^[0-9a-f]{40}(?:\.part)?$/;
export const KEPT_ARTWORK_PASS_DELAY_MS = 10_000;
const FETCH_TIMEOUT_MS = 20_000;
export const KEPT_ARTWORK_MAX_BYTES = 8 * 1024 * 1024;

interface ArtworkRow {
    /** Each address kept on this PC, then its `file:`. */
    keptImages?: Record<string, string>;
    posterUrl?: string | null;
    metadataSnapshot?: DownloadMetadataSnapshot;
    status: ElectronBridgeDownloadStatus;
}

interface Upkeep {
    /** The files the whole list still names: any other one goes. */
    readonly named: ReadonlySet<string>;
    /** The addresses of finished downloads that have no file yet. */
    readonly missing: readonly string[];
}

const names = new Map<string, string>();
/** Refused while online: not asked again before the next start. */
const refused = new Set<string>();
let upkeep: Upkeep | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;

function keptFolder(): string {
    return join(app.getPath('userData'), FOLDER);
}

function keptName(url: string): string {
    let name = names.get(url);
    if (!name) {
        name = createHash('sha1').update(url).digest('hex');
        names.set(url, name);
    }
    return name;
}

function artworkUrls(row: ArtworkRow): string[] {
    const sheet = row.metadataSnapshot;
    const urls = [
        row.posterUrl,
        sheet?.posterUrl,
        sheet?.backdropUrl,
        sheet?.episode?.stillUrl,
    ]
        .map((url) => url?.trim() ?? '')
        .filter((url) => /^https?:\/\//i.test(url));
    return [...new Set(urls)];
}

/** What is kept now; null when the folder cannot be read (nothing is erased). */
async function keptFiles(): Promise<Set<string> | null> {
    try {
        const files = await readdir(keptFolder());
        return new Set(files.filter((file) => KEPT_FILE.test(file)));
    } catch (error) {
        return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
            ? new Set()
            : null;
    }
}

/**
 * Each row with its pictures kept on this PC (`keptImages`: the address, then
 * its `file:`). `whole`: every download is in the list, so a file no row names
 * any more can go.
 */
export async function withKeptArtwork<T extends ArtworkRow>(
    rows: Promise<T[]>,
    whole: boolean
): Promise<(T & Pick<ArtworkRow, 'keptImages'>)[]> {
    const [items, files] = await Promise.all([rows, keptFiles()]);
    if (!files) return items;
    if (whole) planUpkeep(items, files);
    return items.map((item) => {
        const kept = artworkUrls(item).filter((url) =>
            files.has(keptName(url))
        );
        if (kept.length === 0) return item;
        return {
            ...item,
            keptImages: Object.fromEntries(
                kept.map((url) => [
                    url,
                    pathToFileURL(join(keptFolder(), keptName(url))).href,
                ])
            ),
        };
    });
}

function planUpkeep(
    rows: readonly ArtworkRow[],
    files: ReadonlySet<string>
): void {
    const named = new Set<string>();
    const missing = new Set<string>();
    for (const row of rows) {
        for (const url of artworkUrls(row)) {
            const name = keptName(url);
            named.add(name);
            if (
                row.status === 'completed' &&
                !files.has(name) &&
                !refused.has(url)
            ) {
                missing.add(url);
            }
        }
    }
    const nothingToErase = [...files].every((file) => named.has(file));
    upkeep =
        nothingToErase && missing.size === 0
            ? null
            : { named, missing: [...missing] };
    if (upkeep) schedule();
}

function schedule(): void {
    if (timer || running) return;
    timer = setTimeout(() => {
        timer = null;
        void runUpkeep();
    }, KEPT_ARTWORK_PASS_DELAY_MS);
    timer.unref?.();
}

async function runUpkeep(): Promise<void> {
    const work = upkeep;
    upkeep = null;
    if (!work) return;
    running = true;
    try {
        await eraseUnnamed(work.named);
        if (await keepMissing(work.missing)) broadcastDownloadUpdate();
    } catch (error) {
        console.warn('[Downloads] Pictures not kept:', error);
    } finally {
        running = false;
        // A list read meanwhile has its own work.
        if (upkeep) schedule();
    }
}

async function eraseUnnamed(named: ReadonlySet<string>): Promise<void> {
    for (const file of (await keptFiles()) ?? []) {
        if (named.has(file)) continue;
        await unlink(join(keptFolder(), file)).catch(() => undefined);
    }
}

/** True when at least one new picture is on the disk. */
async function keepMissing(urls: readonly string[]): Promise<boolean> {
    // The list this work comes from may be older than the last pass.
    const here = await keptFiles();
    let fresh = false;
    for (const url of urls) {
        if (here?.has(keptName(url))) continue;
        if (!net.isOnline()) break;
        if (await keepPicture(url).catch(() => false)) {
            fresh = true;
        } else if (net.isOnline()) {
            refused.add(url);
        }
    }
    return fresh;
}

async function keepPicture(url: string): Promise<boolean> {
    const response = await requestWithValidatedRedirects<ArrayBuffer>(
        // Idea 55: the page's own requests go there by themselves, not this
        // one. The file keeps the name of the address the rows say.
        pictureAddress(url),
        {
            // Asked as the page asks for it: some hosts refuse an unknown agent.
            headers: { 'User-Agent': session.defaultSession.getUserAgent() },
            maxBodyLength: KEPT_ARTWORK_MAX_BYTES,
            maxContentLength: KEPT_ARTWORK_MAX_BYTES,
            method: 'GET',
            responseType: 'arraybuffer',
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            timeout: FETCH_TIMEOUT_MS,
            validateStatus: (status) => status >= 200 && status < 300,
        },
        { allowPrivateNetworks: true }
    );
    const bytes = Buffer.from(response.data);
    if (!isPicture(bytes)) return false;
    const file = join(keptFolder(), keptName(url));
    await mkdir(keptFolder(), { recursive: true });
    // Whole or absent: a cut write never leaves half a picture.
    await writeFile(`${file}.part`, bytes);
    await rename(`${file}.part`, file);
    return true;
}

/** By its first bytes: a provider's web page answers 200 too. */
function isPicture(bytes: Buffer): boolean {
    const text = (from: number, to: number) =>
        bytes.toString('latin1', from, to);
    return (
        text(0, 3) === '\xff\xd8\xff' ||
        text(0, 4) === '\x89PNG' ||
        text(0, 4) === 'GIF8' ||
        (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') ||
        (text(4, 8) === 'ftyp' && /^avi[fs]$/.test(text(8, 12)))
    );
}
