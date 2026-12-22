/**
 * 3R-FIREBASE-ECOUTE-DIRECT: the steps of `backup-two-pcs-listen.sqlite.spec.ts`,
 * each run in its own process on its own base (`runTwoPcsStep`). B listens
 * (`TWO_PCS_LISTEN=1`) while A hides a category, adds a favorite and sends
 * an old position: B takes them without a restart nor a read-back, and its
 * newer position stays. And (C426 B) A turns « Français seul » off and
 * changes its theme: B follows the first, keeps its own theme.
 */
import {
    BACKUP_OUTBOX_TABLE,
    readMirroredAppSettings,
} from '@iptvnator/shared/database';
import { updateCategoryVisibility } from '../../../database/operations/category.operations';
import { addFavorite } from '../../../database/operations/favorites.operations';
import { savePlaybackPosition } from '../../../database/operations/playback-position.operations';
import { createPlaylist } from '../../../database/operations/playlist.operations';
import {
    category,
    film,
} from '../../../database/operations/testing/xtream-catalog-sync-fixtures';
import { syncXtreamCatalog } from '../../../database/operations/xtream-catalog-sync';
import { signalCatalogImported } from '../../catalog-imported-signal';
import { keepAppSettingsForBackup } from '../backup-settings-mirror';
import {
    mirror,
    pause,
    runTwoPcsStep,
    settled,
    signIn,
    type Pc,
} from './backup-two-pcs-harness';

/** A's account, brought to B by the backup (the same id on both). */
const ACCOUNT = 'listen-account';
const PROVIDER = {
    name: 'Hugo TV',
    serverUrl: 'http://provider.test:8080',
    username: 'hugo-user',
    password: 'pw-secret',
    type: 'xtream' as const,
};
/** The category A hides while B listens. */
const HIDDEN = 'X';
const CATEGORIES = [category(41, HIDDEN), category(42, 'Y')];
/** B's newer position (900 s) on it; A then sends an older one (300 s). */
const BOTH_WATCH = 4101;
/** A's favorite, then A's fresh position: the witnesses that A's send came. */
const FAVORITE = 4201;
const WITNESS = 4102;
const FILMS = [
    film(BOTH_WATCH, 41, 'Le Témoin'),
    film(WITNESS, 41, 'La Preuve'),
    film(FAVORITE, 42, 'Le Favori'),
];
const DAY_MS = 86_400_000;
/** The spec waits for it on B's output before A changes anything. */
const READY = '@@two-pcs-ready@@';
const LISTEN_LIMIT_MS = 60_000;

async function syncLists(pc: Pc): Promise<void> {
    await syncXtreamCatalog(pc.db, ACCOUNT, 'movie', CATEGORIES, FILMS);
}

function contentId(pc: Pc, xtreamId: number): number {
    const row = pc.sqlite
        .prepare(
            'SELECT c.id AS id FROM content c JOIN categories k ON k.id = c.category_id WHERE k.playlist_id = ? AND c.xtream_id = ?'
        )
        .get(ACCOUNT, xtreamId) as { id: number } | undefined;
    if (row === undefined) throw new Error(`no film ${xtreamId}`);
    return row.id;
}

/** What B holds: hidden categories, favorites, positions. */
function view(pc: Pc) {
    const hidden = pc.sqlite
        .prepare(
            'SELECT name FROM categories WHERE playlist_id = ? AND hidden = 1 ORDER BY name'
        )
        .all(ACCOUNT) as { name: string }[];
    const favorites = pc.sqlite
        .prepare(
            'SELECT xtream_id AS id FROM favorites WHERE playlist_id = ? ORDER BY xtream_id'
        )
        .all(ACCOUNT) as { id: number }[];
    const positions = pc.sqlite
        .prepare(
            'SELECT content_xtream_id AS id, position_seconds AS seconds FROM playback_positions WHERE playlist_id = ? ORDER BY content_xtream_id'
        )
        .all(ACCOUNT) as { id: number; seconds: number }[];
    const settings = readMirroredAppSettings(pc.sqlite);
    return {
        hidden: hidden.map((row) => row.name),
        favorites: favorites.map((row) => row.id),
        positions,
        french: settings['showFrenchContentOnly'] ?? null,
        theme: settings['theme'] ?? null,
    };
}

const position = (pc: Pc, xtreamId: number, seconds: number) =>
    savePlaybackPosition(pc.db, ACCOUNT, {
        contentXtreamId: xtreamId,
        contentType: 'vod',
        positionSeconds: seconds,
        durationSeconds: 7000,
    });

const STEPS: Record<string, (pc: Pc) => Promise<unknown>> = {
    /** A: its account and lists, sent first. */
    'a-first': async (pc) => {
        await createPlaylist(pc.db, { id: ACCOUNT, ...PROVIDER });
        await syncLists(pc);
        await keepAppSettingsForBackup(mirror, {
            theme: 'a-theme',
            showFrenchContentOnly: true,
        });
        const connect = await pc.service.connect(signIn(true));
        await settled(pc);
        const sent = await pc.service.sendNow();
        return { connect: connect.error, sent: sent.error };
    },
    /** B: the account read back, its lists, its own newer position sent. */
    'b-first': async (pc) => {
        const connect = await pc.service.connect(signIn(false));
        await settled(pc);
        await syncLists(pc);
        signalCatalogImported();
        await settled(pc);
        await position(pc, BOTH_WATCH, 900);
        // B's window saves its own settings (its own theme).
        await keepAppSettingsForBackup(mirror, {
            theme: 'b-theme',
            showFrenchContentOnly: true,
        });
        const sent = await pc.service.sendNow();
        return { connect: connect.error, sent: sent.error, ...view(pc) };
    },
    /** B, open while A changes: it never starts again nor reads back. */
    'b-listen': async (pc) => {
        await pc.service.start();
        const status = await settled(pc);
        const before = view(pc);
        process.stdout.write(`\n${READY}\n`);
        const until = Date.now() + LISTEN_LIMIT_MS;
        let now = before;
        while (Date.now() < until) {
            now = view(pc);
            const came =
                now.hidden.indexOf(HIDDEN) >= 0 &&
                now.favorites.indexOf(FAVORITE) >= 0 &&
                now.positions.some((row) => row.id === WITNESS) &&
                now.french === false;
            if (came) break;
            await pause(100);
        }
        return { state: status.state, before, ...now };
    },
    /** A: X hidden, a favorite, an OLD position, then a fresh witness. */
    'a-change': async (pc) => {
        await pc.service.start();
        await settled(pc);
        const id = pc.sqlite
            .prepare(
                'SELECT id FROM categories WHERE playlist_id = ? AND name = ?'
            )
            .get(ACCOUNT, HIDDEN) as { id: number };
        await updateCategoryVisibility(pc.db, [id.id], true, true);
        await addFavorite(pc.db, contentId(pc, FAVORITE), ACCOUNT);
        await position(pc, BOTH_WATCH, 300);
        // Written a day ago (a PC that stayed offline): older than B's —
        // never sent over it (3R-FIREBASE-ENVOI-SANS-ECRASER).
        pc.sqlite
            .prepare(
                `UPDATE ${BACKUP_OUTBOX_TABLE} SET changed_at = changed_at - ${DAY_MS} WHERE kind = 'position'`
            )
            .run();
        await position(pc, WITNESS, 120);
        // C426 B: « Français seul » off, and another theme.
        await keepAppSettingsForBackup(mirror, {
            theme: 'a-new-theme',
            showFrenchContentOnly: false,
        });
        const sent = await pc.service.sendNow();
        return { sent: sent.error };
    },
};

runTwoPcsStep(STEPS);
