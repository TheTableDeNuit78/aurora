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
 * Fullscreen follows the phone (3R-TEL-LECTEUR-COUCHE-SEUL-F5; Hugo, 8 Dec
 * 2026 at 14:35: « quand je mets le lecteur en grand en vertical il me met
 * direct en horizontal »; his choice at 14:47: « suivre le tel »). The app
 * locks no orientation: on Android, entering fullscreen, Chrome itself turns
 * the screen to the film's shape (a 16:9 film: landscape). The page's
 * `screen.orientation.unlock()` lifts that lock — the last call wins on the
 * same channel —, so the player in fullscreen follows the phone: held
 * upright it stays upright, turned it turns, as the system's own rotation
 * setting allows (never `lock('any')`, which would override it).
 *
 * Called on entering fullscreen: one lift. Should Chrome lock again later
 * (its own detection may come after the event), each turn of the screen
 * while in fullscreen lifts again. The returned stop ends that watch.
 * Nothing on the PC nor the tablet; nothing where `screen.orientation` is
 * missing (old engines) or refuses (iOS).
 */
export function followPhoneOrientation(view: Window | null): () => void {
    const orientation =
        view && onPhone(view) ? view.screen?.orientation : undefined;
    if (!orientation || typeof orientation.unlock !== 'function') {
        return () => undefined;
    }
    lift(orientation);
    const again = () => lift(orientation);
    orientation.addEventListener?.('change', again);
    return () => orientation.removeEventListener?.('change', again);
}
