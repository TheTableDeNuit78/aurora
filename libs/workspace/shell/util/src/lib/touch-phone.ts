import { DestroyRef, inject, Signal, signal } from '@angular/core';

/**
 * A phone held upright: a touch screen without hover, under 700px wide (the
 * mock-up's bound). There the screens go to a bottom bar, at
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
 * That phone touched by the finger alone: no stylus nor mouse that hovers.
 * What only shows under a pointer never shows there, so a setting that needs
 * one changes nothing (the posters-only wall, `CoverTitlesService`).
 */
export const FINGER_PHONE_MEDIA = `${TOUCH_PHONE_MEDIA} and (any-hover: none)`;

/**
 * The same phone, turned on its side: its short side, now its height, is
 * under 700px, as its width is when held upright. Aurora is held
 * upright on a phone (Hugo, 8 Dec 2026 at 13:04: « pour le téléphone,
 * faudrait verrouiller qu'il soit en vertical, pas d'horizontal, sauf pour le
 * lecteur » ; 13:13, C411: « B et C pour le verrou vertical »); turned, the
 * shell asks to turn it back. Never the PC (a mouse hovers). The phone's big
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
    return followMedia(TOUCH_PHONE_MEDIA);
}

/** `touchPhone()`, with nothing that hovers (`FINGER_PHONE_MEDIA`). */
export function fingerPhone(): Signal<boolean> {
    return followMedia(FINGER_PHONE_MEDIA);
}

/** Whether `media` matches, followed; the same rules as `touchPhone()`. */
export function followMedia(media: string): Signal<boolean> {
    const destroyRef = inject(DestroyRef);
    const query =
        typeof globalThis.matchMedia === 'function'
            ? globalThis.matchMedia(media)
            : null;
    const matches = signal(query?.matches === true);
    if (query) {
        const onChange = () => matches.set(query.matches);
        query.addEventListener('change', onChange);
        destroyRef.onDestroy(() =>
            query.removeEventListener('change', onChange)
        );
    }
    return matches.asReadonly();
}
