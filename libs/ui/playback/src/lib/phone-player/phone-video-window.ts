import { PHONE_SHELL_SELECTOR } from '../player-controls/controls-layout';
import { MINI_PARKING_CLASS } from '../portal-inline-player/mini-player-parking';
import { PHONE_LINES_CLASS } from './phone-video-lines';

/**
 * On the page itself, how the film is seen: `big`, over the whole screen;
 * `mini`, through a hole in the page; `alone`, in Android's small window.
 */
const PAGE = 'data-phone-film';
/** The player's box: what is in it stays above the picture. */
const BOX = 'data-phone-film-box';
/** The `<video>` and all that is around it, up to that box. */
const GLASS = 'data-phone-film-glass';
const SHEET_ID = 'phone-film';

/** What stays in sight with the big player: its box, and what shows over it. */
const KEPT = [`[${BOX}]`, 'app-tv-cast-bar', 'app-source-sync-status']
    .map((one) => `${one}, ${one} *`)
    .join(', ');

const SHEET = `
html[${PAGE}],
html[${PAGE}] body,
[${GLASS}],
[${GLASS}]::backdrop { background: transparent !important; }
html[${PAGE}='big'] app-root :not(${KEPT}) { visibility: hidden !important; }
html[${PAGE}='big'] [${BOX}] { visibility: visible; }
html[${PAGE}='mini'] app-root::before {
    content: '';
    position: fixed;
    inset: 0;
    z-index: -1;
    background: var(--mat-sys-surface);
}
html[${PAGE}='alone'] body,
html[${PAGE}='alone'] body * { visibility: hidden !important; }
html[${PAGE}='alone'] .${PHONE_LINES_CLASS} * { visibility: visible !important; }
`;

type Frame = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

/** All of `page` but `box`, whose corners are rounded by `radius`. */
export function holeIn(page: Frame, box: Frame, radius: number): string {
    const r = Math.min(radius, box.width / 2, box.height / 2);
    const across = box.width - 2 * r;
    const down = box.height - 2 * r;
    const corner = (x: number, y: number) => `a${r} ${r} 0 0 1 ${x} ${y}`;
    return (
        // Wide: the page's own fixed bars lie outside its box.
        `path(evenodd, "M-9999 -9999H99999V99999H-9999Z` +
        `M${box.left - page.left + r} ${box.top - page.top}` +
        `h${across}${corner(r, r)}v${down}${corner(-r, r)}` +
        `h${-across}${corner(-r, -r)}v${-down}${corner(r, -r)}Z")`
    );
}

/**
 * APK-MOBILE.md, 4.19: Android draws the film BEHIND the page
 * (`FilmPlayer.java`), where the page has its `<video>`. From its first
 * picture on, the page is seen through there and nowhere else: our buttons,
 * our menus and our messages stay above it, the rest of the page goes on as
 * before. {@link PhoneVideoWindow.close} leaves no trace.
 *
 * Only a phone's player has a box to see through (`.player-shell--phone`):
 * a tablet or an unfolded phone keeps the page's own player.
 */
export class PhoneVideoWindow {
    private box: HTMLElement | null = null;
    private glass: HTMLElement[] = [];
    private alone = false;
    private sizes: ResizeObserver | null = null;
    private moves: MutationObserver | null = null;

    constructor(private readonly video: () => HTMLVideoElement) {}

    canOpen(): boolean {
        return this.video().closest(PHONE_SHELL_SELECTOR) !== null;
    }

    /** Again and again without harm: it is asked for at each report. */
    open(): void {
        if (this.box) return;
        const box = this.video().closest<HTMLElement>(PHONE_SHELL_SELECTOR);
        if (!box) return;
        this.box = box;
        if (!document.getElementById(SHEET_ID)) {
            const sheet = document.createElement('style');
            sheet.id = SHEET_ID;
            sheet.textContent = SHEET;
            document.head.appendChild(sheet);
        }
        box.setAttribute(BOX, '');
        let one: HTMLElement | null = this.video();
        while (one) {
            one.setAttribute(GLASS, '');
            this.glass.push(one);
            one = one === box ? null : one.parentElement;
        }
        // Big or small, dragged, turned: its style, its class or its size.
        this.sizes = new ResizeObserver(this.follow);
        this.sizes.observe(box);
        this.moves = new MutationObserver(this.follow);
        this.moves.observe(box, { attributeFilter: ['class', 'style'] });
        this.follow();
    }

    /** Android's small window: the picture and its subtitles, nothing else. */
    setAlone(alone: boolean): void {
        this.alone = alone;
        this.follow();
    }

    close(): void {
        this.alone = false;
        if (!this.box) return;
        this.sizes?.disconnect();
        this.moves?.disconnect();
        this.box.removeAttribute(BOX);
        this.glass.splice(0).forEach((one) => one.removeAttribute(GLASS));
        this.box = null;
        document.documentElement.removeAttribute(PAGE);
        this.root()?.style.removeProperty('clip-path');
    }

    private root(): HTMLElement | null {
        return document.querySelector<HTMLElement>('app-root');
    }

    private readonly follow = (): void => {
        const { box } = this;
        if (!box) return;
        const mini = box.closest(`.${MINI_PARKING_CLASS}`) !== null;
        const root = this.root();
        // Under a finger, this runs at each frame. The hole is cut in
        // `app-root` itself, never handed down through a variable of `html`:
        // the whole page inherits that one, and was restyled for it each time.
        if (mini && !this.alone && root) {
            const hole = holeIn(
                root.getBoundingClientRect(),
                box.getBoundingClientRect(),
                parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0
            );
            root.style.setProperty('clip-path', hole);
        } else {
            root?.style.removeProperty('clip-path');
        }
        document.documentElement.setAttribute(
            PAGE,
            this.alone ? 'alone' : mini ? 'mini' : 'big'
        );
        // `phone.js` tells Android where the picture is now.
        window.dispatchEvent(new Event('aurora:place'));
    };
}
