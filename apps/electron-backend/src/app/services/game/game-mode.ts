import { GAME_WHEN_OVER } from '@iptvnator/shared/interfaces';
import { ipcMain } from 'electron';
import { GameWatch } from './game-watch';
import { openWindowsScreen } from './windows-screen';

/**
 * Idea 148, « Pendant un jeu, Aurora se fait oublier »: while he plays, his
 * downloads, his accounts' update and the work Aurora does on its own wait.
 * Off (`registerGameMode` never called: a test, another system), nothing
 * waits.
 */

/** How often Windows is asked: 0.24 ms each time (`windows-screen.ts`). */
export const LOOK_EVERY_MS = 5_000;

let registered = false;
/** « Attendre la fin de tes parties », in the settings: on unless he said no. */
let wanted = true;
let watch: Promise<GameWatch | null> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let running = false;
const over = new Set<() => void>();
const followers = new Set<(running: boolean) => void>();

/** The page asks when a game is over; Windows is looked at from the first question. */
export function registerGameMode(
    platform: NodeJS.Platform = process.platform,
    env: NodeJS.ProcessEnv = process.env
): void {
    ipcMain.handle(GAME_WHEN_OVER, () => whenGameOver());
    // The Electron e2e runs and the speed benches: the game he plays
    // meanwhile must not hold what they measure.
    registered = platform === 'win32' && !env['IPTVNATOR_E2E_DATA_DIR']?.trim();
}

/** Aurora leaves: nobody is told, or what waits would start as it closes. */
export function stopGameMode(): void {
    registered = false;
    if (timer) clearInterval(timer);
    timer = null;
    watch = null;
    running = false;
    over.clear();
    followers.clear();
}

/** His choice in the settings, at the start and at each change. */
export function setWaitDuringGames(wait: boolean): void {
    wanted = wait;
    if (!wait) end();
}

/**
 * Called at each look while a game runs, then once it is over: what could not
 * step aside at first (a download whose server had not answered yet) is asked
 * again.
 */
export function followGames(follower: (running: boolean) => void): () => void {
    followers.add(follower);
    return () => followers.delete(follower);
}

/** Known without asking Windows: `false` until somebody asked. */
export function gameSeen(): boolean {
    return running;
}

/** Looked at now, so a download never starts in the first seconds of a game. */
export async function isGameRunning(): Promise<boolean> {
    if (!registered || !wanted) return false;
    const current = await (watch ??= open());
    // Stopped, or turned off, while koffi loaded.
    if (!current || !registered || !wanted) return false;
    look(current);
    return running;
}

/** Resolves once no game runs; `true` when it had to wait. */
export async function whenGameOver(): Promise<boolean> {
    if (!(await isGameRunning())) return false;
    await new Promise<void>((resolve) => over.add(resolve));
    return true;
}

async function open(): Promise<GameWatch | null> {
    try {
        const current = new GameWatch({
            isRunning,
            now: () => Date.now(),
            ownPath: process.execPath,
            screen: await openWindowsScreen(),
        });
        if (!registered) return null;
        timer = setInterval(() => {
            if (wanted) look(current);
        }, LOOK_EVERY_MS);
        timer.unref();
        console.log('[Games] Windows answers: Aurora waits while he plays');
        return current;
    } catch (error) {
        // Without an answer, nothing waits: as before this idea.
        console.warn('[Games] Windows does not answer:', error);
        return null;
    }
}

function look(current: GameWatch): void {
    let now: boolean;
    try {
        now = current.look();
    } catch (error) {
        console.warn('[Games] A look failed:', error);
        now = false;
    }
    if (!now) {
        end();
        return;
    }
    if (!running) console.log('[Games] A game runs: Aurora waits');
    running = true;
    tell();
}

function end(): void {
    if (!running) return;
    running = false;
    console.log('[Games] The game is over: Aurora goes on');
    tell();
    const waiting = [...over];
    over.clear();
    for (const resolve of waiting) resolve();
}

function tell(): void {
    for (const follower of followers) follower(running);
}

/** A signal 0 only asks; a program of another user answers EPERM. */
function isRunning(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
}
