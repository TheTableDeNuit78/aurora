import { spawn, spawnSync } from 'node:child_process';
import {
    copyFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
} from 'node:fs';
import { join } from 'node:path';
import {
    announce,
    keepTwoSheets,
    makeProfile,
    servePortal,
} from './a-blanc-outils';
import {
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 7, Dec 25): never on master. The probes of the PC's speed
// measures, played ONCE each on a made-up account, as pass.sh starts them: the
// same command, the same profile folder, the same sowing just before the app.
// Nothing is timed. It says which steps a probe cannot do on this code, before
// a measure takes the PC for minutes to find out.
// The account is made up: a step may fail here for want of data and be right on
// the PC. lire.cjs sets those apart, from what the PC has already played.
// ---------------------------------------------------------------------------

const PROBES = join(workspaceRoot, 'tools/aurora-speed-blanc');
const PROFILE = join(workspaceRoot, '.aurora/profil-mesure-speed-f7');
const ELECTRON = join(workspaceRoot, 'node_modules/electron/dist/electron.exe');
/** The runner stops a test at 20 minutes: what is not played by then is said. */
const LAST_START_MS = 13 * 60_000;
const PROBE_LIMIT_MIN = 6;
const PICTURES = 6;

interface Measure {
    /** Its folder under tools/aurora-speed-blanc. */
    nom: string;
    sonde: string;
    env: Record<string, string>;
    /** What pass.sh runs on the profile just before the app (SPEED_BEFORE_EXE). */
    avant: string | null;
    /** The gestures the probe lists; empty when it lists none. */
    gestes: string[];
    /** Minutes the probe may take, six when it does not say. */
    limite?: number;
    /** Its times are told too, round after round: what a later round gives next to the 2nd, inside one launch. */
    temps?: boolean;
}
interface Failure {
    tour: string;
    ecran: string;
    raison: string;
}
interface Base {
    prepare(sql: string): {
        all(...values: unknown[]): { id: number; x: number; p: string }[];
        run(...values: unknown[]): unknown;
    };
    close(): void;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function copyFolder(from: string, to: string): void {
    rmSync(to, {
        force: true,
        maxRetries: 40,
        recursive: true,
        retryDelay: 250,
    });
    cpSync(from, to, { recursive: true });
}

/** Titles seen and begun, as in the PC's copy of the profile. */
function sowHistory(profile: string): void {
    const { DatabaseSync } = (
        process as unknown as { getBuiltinModule(id: string): unknown }
    ).getBuiltinModule('node:sqlite') as {
        DatabaseSync: new (path: string) => Base;
    };
    const db = new DatabaseSync(join(profile, 'databases', 'iptvnator.db'));
    const titles = db.prepare(
        "SELECT content.id AS id, content.xtream_id AS x, categories.playlist_id AS p FROM content JOIN categories ON content.category_id = categories.id WHERE content.type = ? AND content.title LIKE 'FR%' ORDER BY content.id DESC LIMIT ?"
    );
    const seen = db.prepare(
        "INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (?, ?, datetime('now', ?))"
    );
    const begun = db.prepare(
        "INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds, duration_seconds, updated_at) VALUES (?, ?, 'vod', ?, 6000, datetime('now', ?))"
    );
    let minutes = 0;
    for (const [type, count] of [
        ['live', 9],
        ['movie', 6],
        ['series', 3],
    ] as const)
        for (const { id, p } of titles.all(type, count))
            seen.run(id, p, `-${++minutes * 7} minutes`);
    titles
        .all('movie', 6)
        .forEach(({ x, p }, i) =>
            begun.run(p, x, 600 + i * 300, `-${(i + 1) * 9} minutes`)
        );
    db.close();
}

/** One probe on the app, started and closed as pass.sh does. */
async function play(
    { avant, env, limite = PROBE_LIMIT_MIN, nom, sonde }: Measure,
    port: number,
    output: string
): Promise<{ code: number | null; said: string }> {
    const folder = join(PROBES, nom);
    if (avant) {
        const sown = spawnSync(
            process.execPath,
            [join(folder, avant), PROFILE],
            { encoding: 'utf8' }
        );
        if (sown.status !== 0)
            return {
                code: 4,
                said: `le semis refuse : ${sown.stderr}${sown.stdout}`,
            };
    }
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([
            `--remote-debugging-port=${port}`,
            '--mute-audio',
        ]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(PROFILE),
            stdio: 'ignore',
        }
    );
    const closed = new Promise<void>((done) => app.once('exit', () => done()));
    try {
        const probe = spawn(
            process.execPath,
            [join(folder, sonde), String(port), output],
            {
                cwd: workspaceRoot,
                env: {
                    ...process.env,
                    ...env,
                    AURORA_MAIN: workspaceRoot,
                    SPEED_WINDOW: 'f7',
                },
                stdio: ['ignore', 'pipe', 'pipe'],
            }
        );
        let said = '';
        for (const stream of [probe.stdout, probe.stderr])
            stream
                .setEncoding('utf8')
                .on('data', (text: string) => (said += text));
        const limit = setTimeout(() => {
            said += `\narrêtée après ${limite} min\n`;
            probe.kill();
        }, limite * 60_000);
        const code = await new Promise<number | null>((done) =>
            probe.once('close', done)
        );
        clearTimeout(limit);
        return { code, said };
    } finally {
        await Promise.race([closed, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

/** What the probe printed, step by step: a gesture is one JSON line. */
function read(said: string): {
    failures: Failure[];
    played: Set<string>;
    skipped: string[];
    times: string[];
} {
    const failures: Failure[] = [];
    const played = new Set<string>();
    const skipped = new Set<string>();
    const times = new Map<string, unknown[]>();
    for (const line of said.split(/\r?\n/)) {
        const going = /^tour (\d), y aller a raté : (.*)$/.exec(line);
        if (going)
            failures.push({
                ecran: 'y aller',
                raison: going[2],
                tour: going[1],
            });
        if (!line.startsWith('{')) continue;
        let step: Record<string, unknown>;
        try {
            step = JSON.parse(line);
        } catch {
            continue;
        }
        const ecran = String(step['ecran']);
        played.add(ecran);
        const rounds = times.get(ecran) ?? [];
        rounds[Number(step['tour']) - 1] = step['contenu'];
        times.set(ecran, rounds);
        if (step['erreur'])
            failures.push({
                ecran,
                raison: String(step['erreur']),
                tour: String(step['tour']),
            });
        else if (step['passe']) skipped.add(`${ecran} (${step['passe']})`);
    }
    return {
        failures,
        played,
        skipped: [...skipped],
        times: [...times].map(
            ([ecran, rounds]) =>
                `${ecran} ${Array.from(rounds, (ms) => ms ?? '-').join(' ')}`
        ),
    };
}

/** The same failure in both turns is one line. */
function lines(failures: Failure[]): string[] {
    const turns = new Map<string, string[]>();
    for (const { ecran, raison, tour } of failures) {
        const text = `${ecran} : ${raison.slice(0, 170)}`;
        turns.set(text, [...(turns.get(text) ?? []), tour]);
    }
    return [...turns].map(([text, seen]) => `t${seen.join('+')} ${text}`);
}

export function playDry(names: string[], machine: number): void {
    test(`@electron the probes of the speed measures, once each (${machine})`, async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(19 * 60_000);
        const started = Date.now();
        const seconds = (since = started) =>
            Math.round((Date.now() - since) / 1000);
        const measures = (
            JSON.parse(
                readFileSync(join(__dirname, 'a-blanc.json'), 'utf8')
            ) as Measure[]
        ).filter(({ nom }) => names.includes(nom));
        const template = join(dataDir, 'modele');
        let stage = 'the profile';
        let pictures = 0;
        const { origin, server } = await servePortal();
        try {
            await resetMockServers(request, ['xtream']);
            rmSync(PROFILE, { force: true, recursive: true });
            const counts = await makeProfile(
                PROFILE,
                { compte: 'large', etapes: [], liste: true },
                origin
            );
            keepTwoSheets(PROFILE);
            sowHistory(PROFILE);
            copyFolder(PROFILE, template);
            announce(
                `BLANC machine ${machine}`,
                `profil en ${seconds()} s ; ${counts}`
            );

            for (const [i, measure] of measures.entries()) {
                const { gestes, nom } = measure;
                stage = nom;
                if (Date.now() - started > LAST_START_MS) {
                    announce(
                        `BLANC ${nom}`,
                        `PAS JOUÉE : ${seconds()} s déjà passées`
                    );
                    continue;
                }
                copyFolder(template, PROFILE);
                const folder = test.info().outputPath(nom);
                mkdirSync(folder, { recursive: true });
                const output = join(folder, 'passage-1.json');
                const since = Date.now();
                const { code, said } = await play(measure, 9600 + i, output);
                const { failures, played, skipped, times } = read(said);
                if (measure.temps) announce(`TEMPS ${nom}`, times.join('\n'));
                const missing = gestes.filter((geste) => !played.has(geste));

                const shown: string[] = [];
                for (const { ecran, tour } of failures) {
                    const picture = output.replace(/\.json$/, `-${ecran}.png`);
                    if (tour !== '1' || pictures >= PICTURES) continue;
                    if (!existsSync(picture)) continue;
                    pictures++;
                    copyFileSync(
                        picture,
                        test.info().outputPath(`a-blanc-rate-${pictures}.png`)
                    );
                    shown.push(`image ${pictures} : ${ecran}`);
                }
                announce(
                    `BLANC ${nom}`,
                    [
                        `code ${code} ; ${seconds(since)} s ; ${played.size} gestes joués sur ${gestes.length || '?'}`,
                        ...lines(failures).map((line) => `RATÉ ${line}`),
                        ...(missing.length
                            ? [`PAS JOUÉS ${missing.join(', ')}`]
                            : []),
                        ...skipped.map((line) => `PASSÉ ${line}`),
                        ...shown,
                        ...(code && !failures.length
                            ? [`DIT ${said.slice(-1200)}`]
                            : []),
                    ].join('\n')
                );
            }
        } catch (error) {
            announce(
                `BLANC panne ${machine}`,
                `${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
            );
            throw error;
        } finally {
            server.closeAllConnections();
            server.close();
            rmSync(PROFILE, {
                force: true,
                maxRetries: 40,
                recursive: true,
                retryDelay: 250,
            });
        }
    });
}
