import { INLINE_PLAYER_PHONE_MEDIA } from '../portal-inline-player/inline-player-phone';

/** The phone, upright or turned — never the tablet, never the PC. */
function onPhone(view: Window): boolean {
    return (
        typeof view.matchMedia === 'function' &&
        view.matchMedia(INLINE_PLAYER_PHONE_MEDIA).matches === true
    );
}

/** Lifts any orientation lock; where the API refuses (iOS), nothing. */
function lift(orientation: ScreenOrientation): void {
    try {
        orientation.unlock();
    } catch {
        return;
    }
}

/**
 * Locks the screen lying down, either side; `false` where the engine has no
 * lock, or refuses it (iOS; a page out of fullscreen; a lock aborted).
 */
async function lieDown(orientation: ScreenOrientation): Promise<boolean> {
    try {
        await orientation.lock('landscape');
        return true;
    } catch {
        return false;
    }
}

/** Locks the screen upright; a refusal or an abort is only waited for. */
async function standUpright(orientation: ScreenOrientation): Promise<void> {
    try {
        await orientation.lock('portrait');
    } catch {
        // Refused, or aborted by another lock: the leave goes on.
    }
}

/**
 * How long the app waits for the screen to stand up before it leaves
 * fullscreen anyway (a lock that never answers). Chrome answers a lock once
 * the screen has turned — a few hundred ms on a phone; leaving sooner aborts
 * the turn, and the screen would stay lying.
 */
export const STAND_UP_WAIT_MS = 1000;

/** Settles when `work` does, or after `ms`, whichever comes first. */
function within(ms: number, work: Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
    });
    return Promise.race([work, late]).then(() => clearTimeout(timer));
}

const nothing = (): void => undefined;

/** The follow of one screen and how many fullscreens hold it. */
interface ScreenFollow {
    holders: number;
    stop: () => void;
    /** Before the app leaves fullscreen; resolves to its undo. */
    standUp: () => Promise<() => void>;
}

const follows = new WeakMap<ScreenOrientation, ScreenFollow>();

/**
 * Fullscreen on the phone lies down (3R-TEL-GRAND-COUCHE-SEUL-F5; Hugo, 8 Dec
 * 2026 at 22:37: « quand je suis en vertical et que je met en grand le tel se
 * tourne automatiquement ? »; his choice at 22:48, C420 « B »). Entering
 * fullscreen, the app locks the screen lying down: held upright, the film
 * turns at once, whatever its shape; in fullscreen it follows the phone from
 * one side to the other, never upright — should Chrome's own lock, which may
 * come after ours, set it upright again, it lies down again. Leaving
 * fullscreen, the lock is lifted: the screen is free — by the player's own
 * button, upright first (`standPhoneUp`); by Android's back, Chrome leaves
 * before the app can ask anything (a lock needs fullscreen).
 *
 * Where the lock is refused, as before (3R-TEL-LECTEUR-COUCHE-SEUL-F5, « suivre
 * le tel »): Chrome's own lock is lifted, again at each turn of the screen,
 * so the player follows the phone. Nothing on the PC nor the tablet; nothing
 * where `screen.orientation` is missing (old engines). The returned stop ends
 * it all, the lock coming after it included.
 *
 * One follow per screen, shared: the web player's page holds two fullscreens
 * on the same stage — the player's controls and the channel panel around them
 * (a film included). Two locks in a row abort each other on a phone
 * (`AbortError`): the screen would not lie down at all; and a channel switch
 * remounts the player, whose leaving would lift the lock in fullscreen. So
 * the first holder locks, the others join, and the lock is lifted when the
 * last one leaves (seen by the e2e on 9 Dec 2026 at 00:31). A stop called
 * twice counts once.
 */
export function followPhoneOrientation(view: Window | null): () => void {
    const orientation =
        view && onPhone(view) ? view.screen?.orientation : undefined;
    if (!orientation || typeof orientation.unlock !== 'function') {
        return () => undefined;
    }
    const follow = follows.get(orientation) ?? startFollow(orientation);
    follows.set(orientation, follow);
    follow.holders++;
    let holding = true;
    return () => {
        if (!holding) return;
        holding = false;
        follow.holders--;
        if (follow.holders > 0) return;
        follows.delete(orientation);
        follow.stop();
    };
}

/**
 * Before the app leaves fullscreen itself — the player's button, its F key
 * (3R-TEL-COUCHE-SORTIE-BOUTON-F5; Hugo, TESTS.md of 9 Dec 2026 at 02:30:
 * « quand le lecteur est couche et que je quitte le grand lecteur en appuyant
 * sur le bouton direct sur le lecteur le tel reste couche et ne revient pas
 * en vertical »). Lifting the lock is not enough: Chrome keeps the
 * orientation of the moment (Marcos Cáceres, editor of the Screen
 * Orientation spec, W3C, 31 Oct 2022: « if you exit fullscreen in
 * "landscape-*", you stay in "landscape-*" »). So the screen the app holds
 * lying is locked upright first — a lock needs fullscreen — and the follow
 * stops laying it down; the app then leaves, and the lock lifted keeps it
 * upright (out of the player the app is upright: Hugo, 8 Dec 2026 at 13:04).
 * It waits for the turn, `STAND_UP_WAIT_MS` at most; a second call joins the
 * first. Resolves to an undo, for a leave that failed: the follow lies the
 * screen down again. Where the app holds no lying lock (the PC, the tablet,
 * a lock refused or not come yet): resolves at once, nothing asked.
 */
export function standPhoneUp(view: Window | null): Promise<() => void> {
    const orientation = view?.screen?.orientation;
    const follow = orientation ? follows.get(orientation) : undefined;
    return follow ? follow.standUp() : Promise.resolve(nothing);
}

/** Locks `orientation` lying down and follows its turns, until `stop`. */
function startFollow(orientation: ScreenOrientation): ScreenFollow {
    let left = false;
    let lying = false;
    // Set before the upright lock is asked: its turn may be told at once.
    let standing = false;
    let stood: Promise<() => void> = Promise.resolve(nothing);
    const isUpright = (): boolean =>
        orientation.type?.startsWith('portrait') === true;
    const onTurn = (): void => {
        if (!lying) {
            lift(orientation);
        } else if (!standing && isUpright()) {
            void lieDown(orientation);
        }
    };
    const lieAgain = (): void => {
        if (left || !standing) return;
        standing = false;
        if (isUpright()) void lieDown(orientation);
    };
    void lieDown(orientation).then((locked) => {
        if (left) {
            // Left before the lock came: the screen is free again.
            if (locked) lift(orientation);
            return;
        }
        lying = locked;
        if (!locked) lift(orientation);
        orientation.addEventListener?.('change', onTurn);
    });
    return {
        holders: 0,
        stop: () => {
            left = true;
            orientation.removeEventListener?.('change', onTurn);
            lift(orientation);
        },
        standUp: () => {
            // A stopped follow has left `follows`: only `lying` is asked.
            if (!lying) return Promise.resolve(nothing);
            if (!standing) {
                standing = true;
                stood = within(
                    STAND_UP_WAIT_MS,
                    standUpright(orientation)
                ).then(() => lieAgain);
            }
            return stood;
        },
    };
}
