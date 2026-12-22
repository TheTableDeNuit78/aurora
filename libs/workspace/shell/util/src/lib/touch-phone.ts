import { DestroyRef, inject, Signal, signal } from '@angular/core';

/**
 * A phone held upright: a touch screen without hover, narrower than the
 * mockup's tablet (700px and up). There the screens go to a bottom bar, at
 * the thumb (Hugo, 1 Dec 2026, #1622: « j'ai pas un onglet film ou série sur
 * mon téléphone. Mais ça, c'est pas grave, tu le règles là quand on va
 * importer les maquettes du téléphone » ; 7 Dec 2026 at 17:47: « je veux bien
 * la maquette du téléphone »). A mouse never answers it: on the PC nothing
 * changes, even in a narrow window.
 *
 * Here, in the shell's util, so every screen of the phone's mock-ups (Hugo,
 * 7 Dec 2026 at 19:53: « fait les autres ecrans de telephone ») asks the
 * same question as the bottom bar (M0).
 */
export const TOUCH_PHONE_MEDIA =
    '(hover: none) and (pointer: coarse) and (max-width: 699px)';

/**
 * The same phone, turned on its side: its short side, now its height, is
 * under the tablet's 700px, as its width is when held upright. Aurora is held
 * upright on a phone (Hugo, 8 Dec 2026 at 13:04: « pour le téléphone,
 * faudrait verrouiller qu'il soit en vertical, pas d'horizontal, sauf pour le
 * lecteur » ; 13:13, C411: « B et C pour le verrou vertical »); turned, the
 * shell asks to turn it back. Never the PC (a mouse hovers), nor the tablet
 * (its short side is 700px and up), even lying on its side. The phone's big
 * player lies down with it: the veil is not for it (its sheet).
 */
export const TOUCH_PHONE_LANDSCAPE_MEDIA =
    '(hover: none) and (pointer: coarse) and (orientation: landscape) and (max-height: 699px)';

/**
 * Whether the device is a phone, held either way: upright or on its side,
 * its short side is under 700px. Read once, at the start: a device keeps its
 * short side, so only a phone ever fetches the veil that asks to stand it up
 * again (`AppComponent`), and the PC's start never pays for it. Without
 * `matchMedia` (jest without a fake), false.
 */
export function isTouchPhoneAnyWay(): boolean {
    return (
        typeof globalThis.matchMedia === 'function' &&
        globalThis.matchMedia(
            `${TOUCH_PHONE_MEDIA}, ${TOUCH_PHONE_LANDSCAPE_MEDIA}`
        ).matches
    );
}

/**
 * Whether the device is a phone held upright, following it when it turns.
 * Called in an injection context: the listener goes with its owner. Without
 * `matchMedia` (jest without a fake), false.
 */
export function touchPhone(): Signal<boolean> {
    const destroyRef = inject(DestroyRef);
    const query =
        typeof globalThis.matchMedia === 'function'
            ? globalThis.matchMedia(TOUCH_PHONE_MEDIA)
            : null;
    const phone = signal(query?.matches === true);
    if (query) {
        const onChange = () => phone.set(query.matches);
        query.addEventListener('change', onChange);
        destroyRef.onDestroy(() =>
            query.removeEventListener('change', onChange)
        );
    }
    return phone.asReadonly();
}
