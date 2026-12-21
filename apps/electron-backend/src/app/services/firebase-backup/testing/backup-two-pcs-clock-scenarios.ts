/**
 * 3R-FIREBASE-HORLOGE (C409 B): the steps of
 * `backup-two-pcs-clock.sqlite.spec.ts`, each run in its own process on its
 * own base (`runTwoPcsStep`). B changes a position and sends it; then A,
 * whose clock is late (`TWO_PCS_CLOCK_LAG_MS`), changes the same position
 * before its engine starts. A's change is the real last one: its read-back
 * keeps it and sends it, and B gets it.
 */
import { BACKUP_OUTBOX_TABLE } from '@iptvnator/shared/database';
import { savePlaybackPosition } from '../../../database/operations/playback-position.operations';
import { createPlaylist } from '../../../database/operations/playlist.operations';
import {
    category,
    film,
} from '../../../database/operations/testing/xtream-catalog-sync-fixtures';
import { syncXtreamCatalog } from '../../../database/operations/xtream-catalog-sync';
import { signalCatalogImported } from '../../catalog-imported-signal';
import {
    clockLagMs,
    markKinds,
    runTwoPcsStep,
    settled,
    signIn,
    type Pc,
} from './backup-two-pcs-harness';

const ACCOUNT = 'clock-account';
const PROVIDER = {
    name: 'Hugo TV',
    serverUrl: 'http://provider.test:8080',
    username: 'hugo-user',
    password: 'pw-secret',
    type: 'xtream' as const,
};
const CATEGORIES = [category(51, 'Films')];
/** The film both PCs watch. */
const BOTH_WATCH = 5101;
const FILMS = [film(BOTH_WATCH, 51, 'La Montre')];

async function syncLists(pc: Pc): Promise<void> {
    await syncXtreamCatalog(pc.db, ACCOUNT, 'movie', CATEGORIES, FILMS);
}

/** The position each PC shows. */
function seconds(pc: Pc): number | null {
    const row = pc.sqlite
        .prepare(
            'SELECT position_seconds AS seconds FROM playback_positions WHERE playlist_id = ? AND content_xtream_id = ?'
        )
        .get(ACCOUNT, BOTH_WATCH) as { seconds: number } | undefined;
    return row?.seconds ?? null;
}

const position = (pc: Pc, value: number) =>
    savePlaybackPosition(pc.db, ACCOUNT, {
        contentXtreamId: BOTH_WATCH,
        contentType: 'vod',
        positionSeconds: value,
        durationSeconds: 7000,
    });

const STEPS: Record<string, (pc: Pc) => Promise<unknown>> = {
    /** A: its account and lists, sent. */
    'a-first': async (pc) => {
        await createPlaylist(pc.db, { id: ACCOUNT, ...PROVIDER });
        await syncLists(pc);
        const connect = await pc.service.connect(signIn(true));
        await settled(pc);
        const sent = await pc.service.sendNow();
        return { connect: connect.error, sent: sent.error };
    },
    /** B: the account read back, then its lists. */
    'b-first': async (pc) => {
        const connect = await pc.service.connect(signIn(false));
        await settled(pc);
        await syncLists(pc);
        signalCatalogImported();
        await settled(pc);
        return { connect: connect.error, seconds: seconds(pc) };
    },
    /** B (on time): 900 s, sent. */
    'b-change': async (pc) => {
        await pc.service.start();
        await settled(pc);
        await position(pc, 900);
        const sent = await pc.service.sendNow();
        return { sent: sent.error, seconds: seconds(pc) };
    },
    /**
     * A (late by the lag): 300 s, AFTER B's 900 s in truth, before its
     * engine starts; dated by its late clock. Its start's read-back finds
     * B's 900 s in Firebase: its own change must stay, then leave.
     */
    'a-late-change': async (pc) => {
        await position(pc, 300);
        // SQLite's `now` is the real one: A's late clock dated it so.
        pc.sqlite
            .prepare(
                `UPDATE ${BACKUP_OUTBOX_TABLE} SET changed_at = changed_at - ? WHERE kind = 'position'`
            )
            .run(clockLagMs());
        const marksBefore = markKinds(pc);
        await pc.service.start();
        await settled(pc);
        const afterReadBack = seconds(pc);
        const sent = await pc.service.sendNow();
        return {
            marksBefore,
            afterReadBack,
            sent: sent.error,
            marksAfter: markKinds(pc),
        };
    },
    /** B, started again: its read-back brings A's last change. */
    'b-restarts': async (pc) => {
        await pc.service.start();
        await settled(pc);
        return { seconds: seconds(pc), marks: markKinds(pc) };
    },
};

runTwoPcsStep(STEPS);
