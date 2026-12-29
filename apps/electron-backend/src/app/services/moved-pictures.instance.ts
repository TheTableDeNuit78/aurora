import { net } from 'electron';
import type { PictureSite } from '../database/operations/picture-sites.operations';
import { onCatalogChanged, onCatalogImported } from './catalog-imported-signal';
import { askAWorkerOfItsOwn } from './database-worker-of-its-own';
import {
    findMovedSites,
    keptMovedSites,
    redirectMovedPictures,
    type PictureAnswer,
} from './moved-pictures';
import { MOVED_PICTURE_SITES, store } from './store.service';

/** The app's own search of the picture sites that moved: its timer, worker and network. */
const START_MS = 10_000;
/** An import signals several times: one search, once it is quiet. */
const AFTER_AN_IMPORT_MS = 30_000;
const ANSWER_MS = 6_000;

/**
 * Off in the Electron e2e runs and the speed benches, which set
 * IPTVNATOR_E2E_DATA_DIR, unless one sets its delay
 * (as `series-backdrop-fill.instance.ts`).
 */
function startDelayMs(): number | null {
    const raw = process.env['AURORA_MOVED_PICTURES_START_MS']?.trim();
    if (raw) return Number(raw);
    return process.env['IPTVNATOR_E2E_DATA_DIR']?.trim() ? null : START_MS;
}

async function askPicture(address: string): Promise<PictureAnswer> {
    try {
        const response = await net.fetch(address, {
            headers: { Accept: 'image/*' },
            signal: AbortSignal.timeout(ANSWER_MS),
        });
        void response.body?.cancel().catch(() => undefined);
        const type = response.headers.get('content-type') ?? '';
        return response.ok && type.startsWith('image/') ? 'picture' : 'other';
    } catch {
        return 'silent';
    }
}

async function search(): Promise<void> {
    const known = keptMovedSites();
    const accounts =
        await askAWorkerOfItsOwn<PictureSite[][]>('DB_PICTURE_SITES');
    const moved = await findMovedSites(accounts, askPicture, known);
    if (JSON.stringify(moved) === JSON.stringify(known)) return;
    store.set(MOVED_PICTURE_SITES, moved);
    redirectMovedPictures(moved);
}

let timer: ReturnType<typeof setTimeout> | null = null;
let unsubscribe: (() => void)[] = [];

function searchIn(delay: number): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
        timer = null;
        search().catch((error) =>
            console.warn('[Moved pictures] Search failed:', error)
        );
    }, delay);
    timer.unref?.();
}

export function startMovedPictures(): void {
    const delay = startDelayMs();
    if (unsubscribe.length > 0 || delay === null) return;
    const afterAnImport = () => searchIn(AFTER_AN_IMPORT_MS);
    unsubscribe = [
        onCatalogImported(afterAnImport),
        onCatalogChanged(afterAnImport),
    ];
    searchIn(delay);
}

export function stopMovedPictures(): void {
    for (const stop of unsubscribe) stop();
    unsubscribe = [];
    if (timer) clearTimeout(timer);
    timer = null;
}
