import { signal } from '@angular/core';

/**
 * The phone held upright: the shell's `TOUCH_PHONE_MEDIA`
 * (`libs/workspace/shell/util/src/lib/touch-phone.ts`).
 */
export const PHONE_UPRIGHT_MEDIA =
    '(hover: none) and (pointer: coarse) and (max-width: 699px)';
/** The phone turned: as wide as a small PC window, but never as tall. */
export const PHONE_TURNED_MEDIA =
    '(hover: none) and (pointer: coarse) and (max-height: 499px)';
/**
 * Either. Never `(hover: none) and (pointer: coarse)` alone (the controls'
 * `TOUCH_PHONE_QUERY`): it matches the tablet too, which keeps its layout.
 */
export const INLINE_PLAYER_PHONE_MEDIA = `${PHONE_UPRIGHT_MEDIA}, ${PHONE_TURNED_MEDIA}`;

/** What the phone's top row reads from the controls under it. */
export interface PhoneChrome {
    /** The controls show — or there is no dock to show (loading, error). */
    readonly visible: boolean;
    /** Buttons in the controls' top-right corner (ⓘ…): the row's corner
     * sits to their left. */
    readonly cornerButtons: number;
    /** ⓘ's panel is open: the title steps aside so it does not cover it. */
    readonly statsOpen: boolean;
    /** The error card is up: the top row takes its own place above it
     * (3R-TEL-ERREUR-LECTEUR-CHEVAUCHE-F5). */
    readonly diagnostic: boolean;
}

const SHOWN: PhoneChrome = {
    visible: true,
    cornerButtons: 0,
    statsOpen: false,
    diagnostic: false,
};

/**
 * Reads the controls' own state from their DOM: the dock's `--visible`
 * class, the corner's buttons, ⓘ's panel and the error card. The phone's
 * top row (‹, the title, the player's corner) lives in the inline player,
 * outside the controls, and fades with them as the mock-up's does
 * (`lecteur.html:90`).
 */
export function readPhoneChrome(root: ParentNode): PhoneChrome {
    const bar = root.querySelector('.player-controls__bar');
    const corner = root.querySelector('.player-controls__corner');
    const diagnostic =
        root.querySelector('app-playback-diagnostic-panel') !== null;
    return {
        visible:
            bar === null ||
            bar.classList.contains('player-controls__bar--visible') ||
            diagnostic,
        cornerButtons: corner ? corner.querySelectorAll('button').length : 0,
        statsOpen:
            root.querySelector('.player-controls__stats-popover') !== null,
        diagnostic,
    };
}

function sameChrome(a: PhoneChrome, b: PhoneChrome): boolean {
    return (
        a.visible === b.visible &&
        a.cornerButtons === b.cornerButtons &&
        a.statsOpen === b.statsOpen &&
        a.diagnostic === b.diagnostic
    );
}

/**
 * The inline player on a phone (T-TEL-LECTEUR): whether the phone query
 * matches, and the controls' state its top row follows. Nothing runs on
 * the PC: no query match, no observer.
 */
export class InlinePlayerPhone {
    readonly active = signal(false);
    readonly chrome = signal<PhoneChrome>(SHOWN, { equal: sameChrome });
    private readonly query: MediaQueryList | null;
    private readonly onChange = (event: MediaQueryListEvent) =>
        this.active.set(event.matches);

    constructor() {
        this.query =
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function'
                ? window.matchMedia(INLINE_PLAYER_PHONE_MEDIA)
                : null;
        if (this.query) {
            this.active.set(this.query.matches === true);
            this.query.addEventListener?.('change', this.onChange);
        }
    }

    /** Follows the controls inside `root` until the returned stop. */
    watch(root: HTMLElement): () => void {
        const read = () => this.chrome.set(readPhoneChrome(root));
        read();
        if (typeof MutationObserver === 'undefined') {
            return () => this.chrome.set(SHOWN);
        }
        const observer = new MutationObserver(read);
        observer.observe(root, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['class'],
        });
        return () => {
            observer.disconnect();
            this.chrome.set(SHOWN);
        };
    }

    dispose(): void {
        this.query?.removeEventListener?.('change', this.onChange);
    }
}
