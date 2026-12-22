/**
 * 3R-FIREBASE-COURSE-DEUX-PC: the steps of `backup-two-pcs-race.sqlite.spec.ts`,
 * each run in its own process on its own base (`runTwoPcsStep`), both PCs
 * listening (`TWO_PCS_LISTEN=1`). A writes a position and sends it; its relay
 * holds the send on the way; B then writes the same place, newer, and sends
 * it first; A's older send lands last — Firebase holds it a moment, and the
 * PCs that hold B's newer one put it back (3R-FIREBASE-ENVOI-COURSE,
 * `backup-listen-newest.ts`).
 *
 * A step waits for the spec's go as a file the spec writes in its data
 * folder (no stdin to wire): `go-write`, then, for B, `go-end`.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { savePlaybackPosition } from '../../../database/operations/playback-position.operations';
import { createPlaylist } from '../../../database/operations/playlist.operations';
import {
    category,
    film,
} from '../../../database/operations/testing/xtream-catalog-sync-fixtures';
import { syncXtreamCatalog } from '../../../database/operations/xtream-catalog-sync';
import { signalCatalogImported } from '../../catalog-imported-signal';
import {
    pause,
    runTwoPcsStep,
    settled,
    signIn,
    type Pc,
} from './backup-two-pcs-harness';

/** A's account, brought to B by the backup (the same id on both). */
const ACCOUNT = 'race-account';
const PROVIDER = {
    name: 'Hugo TV',
    serverUrl: 'http://provider.test:8080',
    username: 'hugo-user',
    password: 'pw-secret',
    type: 'xtream' as const,
};
const CATEGORIES = [category(51, 'Z')];
/** The film both PCs watch: A at 300 s first, B at 900 s just after. */
const RACED = 5101;
const FILMS = [film(RACED, 51, 'La Course')];
/** The spec waits for it on a step's output before it writes a go. */
const READY = '@@two-pcs-ready@@';
const GO_LIMIT_MS = 60_000;

async function syncLists(pc: Pc): Promise<void> {
    await syncXtreamCatalog(pc.db, ACCOUNT, 'movie', CATEGORIES, FILMS);
}

/** Until the spec writes `name` in this PC's data folder. */
async function go(name: string): Promise<void> {
    const file = join(process.env['IPTVNATOR_E2E_DATA_DIR'] ?? '', name);
    const until = Date.now() + GO_LIMIT_MS;
    while (!existsSync(file)) {
        if (Date.now() > until) throw new Error(`no ${name}`);
        await pause(25);
    }
}

/** The positions this PC holds. */
const positions = (pc: Pc) =>
    pc.sqlite
        .prepare(
            'SELECT content_xtream_id AS id, position_seconds AS seconds FROM playback_positions WHERE playlist_id = ? ORDER BY content_xtream_id'
        )
        .all(ACCOUNT) as { id: number; seconds: number }[];

const position = (pc: Pc, seconds: number) =>
    savePlaybackPosition(pc.db, ACCOUNT, {
        contentXtreamId: RACED,
        contentType: 'vod',
        positionSeconds: seconds,
        durationSeconds: 7000,
    });

const STEPS: Record<string, (pc: Pc) => Promise<unknown>> = {
    /** A: its account and lists, sent first. */
    'a-first': async (pc) => {
        await createPlaylist(pc.db, { id: ACCOUNT, ...PROVIDER });
        await syncLists(pc);
        const connect = await pc.service.connect(signIn(true));
        await settled(pc);
        const sent = await pc.service.sendNow();
        return { connect: connect.error, sent: sent.error };
    },
    /** B: the account read back, its lists. */
    'b-first': async (pc) => {
        const connect = await pc.service.connect(signIn(false));
        await settled(pc);
        await syncLists(pc);
        signalCatalogImported();
        await settled(pc);
        return { connect: connect.error, positions: positions(pc) };
    },
    /**
     * A, listening: at the go (its relay's door closed by then), 300 s
     * written and sent — the send waits at the door until the spec opens it.
     */
    'a-race': async (pc) => {
        await pc.service.start();
        await settled(pc);
        process.stdout.write(`\n${READY}\n`);
        await go('go-write');
        await position(pc, 300);
        const sent = await pc.service.sendNow();
        return { sent: sent.error };
    },
    /**
     * B, listening: at the go (A's send held), 900 s written — after A's,
     * newer — and sent; then open until the spec has seen Firebase settle.
     */
    'b-race': async (pc) => {
        await pc.service.start();
        await settled(pc);
        const before = positions(pc);
        process.stdout.write(`\n${READY}\n`);
        await go('go-write');
        await position(pc, 900);
        const sent = await pc.service.sendNow();
        await go('go-end');
        return { before, sent: sent.error, positions: positions(pc) };
    },
    /** A again, later: what it holds once started. */
    'a-read': async (pc) => {
        await pc.service.start();
        await settled(pc);
        return { positions: positions(pc) };
    },
};

runTwoPcsStep(STEPS);
