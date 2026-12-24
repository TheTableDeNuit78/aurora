import type { FrontApp, WindowsScreen } from './windows-screen';

/** `SHQueryUserNotificationState`: something fills the screen. */
const FILLS_THE_SCREEN = 2;
/** The same: a Direct3D program has the screen for itself. */
const HAS_THE_SCREEN = 3;

/** Left for this long, the game is over, even still open. */
export const GAME_LEFT_MS = 5 * 60 * 1000;
/** A program Windows did not know is looked up again after this long. */
export const GAMES_READ_AGAIN_MS = 60 * 1000;

/** Where the stores put their games — and their launchers, never full screen. */
const STORE_FOLDERS =
    /\\(?:steamapps\\common|epic games|riot games|ubisoft game launcher\\games|gog galaxy\\games|xboxgames|ea games)\\/i;
/** An animated desktop, bought and kept like a game. */
const NEVER_A_GAME = /\\wallpaper_engine\\/i;

export interface GameWatchDeps {
    readonly screen: WindowsScreen;
    readonly isRunning: (pid: number) => boolean;
    readonly now: () => number;
    /** Aurora's own program: full screen, it plays a film. */
    readonly ownPath: string;
}

/**
 * Idea 148: is he playing a game? What is in front of him is one when Windows
 * counts it among its games, in a window too; or when it fills the screen from
 * a store's folder; or when it has the screen for itself. A film in full
 * screen, here or in a browser, is none of them.
 *
 * It lasts while its program runs: a look at Aurora on the other screen does
 * not end it. Left for five minutes, it does: a game forgotten open must not
 * hold his downloads all night.
 */
export class GameWatch {
    private game: { readonly pid: number; seenAt: number } | null = null;
    private games: ReadonlySet<string> = new Set();
    private gamesReadAt = Number.NEGATIVE_INFINITY;

    constructor(private readonly deps: GameWatchDeps) {}

    /** Looks now; `true` while a game is under way. */
    look(): boolean {
        const now = this.deps.now();
        const front = this.deps.screen.front();
        if (front && (front.pid === this.game?.pid || this.isGame(front))) {
            this.game = { pid: front.pid, seenAt: now };
        } else if (
            this.game &&
            (now - this.game.seenAt >= GAME_LEFT_MS ||
                !this.deps.isRunning(this.game.pid))
        ) {
            this.game = null;
        }
        return this.game !== null;
    }

    private isGame({ path, screen }: FrontApp): boolean {
        if (path === null) return screen === HAS_THE_SCREEN;
        const program = path.toLowerCase();
        if (
            program === this.deps.ownPath.toLowerCase() ||
            NEVER_A_GAME.test(program)
        ) {
            return false;
        }
        return (
            screen === HAS_THE_SCREEN ||
            (screen === FILLS_THE_SCREEN && STORE_FOLDERS.test(program)) ||
            this.isKnown(program)
        );
    }

    /** Windows adds a game the first time it is played. */
    private isKnown(program: string): boolean {
        if (
            !this.games.has(program) &&
            this.deps.now() - this.gamesReadAt >= GAMES_READ_AGAIN_MS
        ) {
            this.gamesReadAt = this.deps.now();
            this.games = this.deps.screen.games();
        }
        return this.games.has(program);
    }
}
