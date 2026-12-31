import type { MiniPlayerMarks } from '@iptvnator/ui/components/mini-player-keep-clear';
import {
    MiniPlayerBox,
    clampMiniBox,
    miniHeight,
    placedMiniBox,
    readMiniStorage,
    readMiniViewport,
    saveMiniBox,
} from './mini-player-box';
import { clearMiniDesktopRect } from './mini-player-desktop-box';
import { watchMiniObstacles } from './mini-player-obstacle-watch';

/**
 * T-TEL-MINI-LECTEUR — the phone's mini, where it is: where a finger left it,
 * else bottom right. While the bar with « Enregistrer » shows, it stands over
 * it (31 Dec 2026: it hid half of the button and took the touch), its kept
 * place unchanged, and goes back there once the bar is gone.
 * `MiniPlayerService` owns one; it draws the mini at the box this hands it.
 */
export class MiniPhonePlace {
    /** Under a finger. */
    private held = false;
    /** Over a bar, out of its kept place. */
    private raised = false;
    private unwatch: (() => void) | null = null;

    constructor(
        private readonly doc: Document,
        private readonly bars: MiniPlayerMarks,
        private readonly draw: (box: MiniPlayerBox) => void
    ) {}

    /** Made small. */
    open(): void {
        this.stop();
        this.put();
        this.unwatch = watchMiniObstacles(this.doc, this.bars, () => {
            // Never under the finger: it settles clear of them (`move`). And
            // a page that scrolls without a bar reads nothing.
            const barred = this.raised || this.bars.elements().length > 0;
            if (barred && !this.held) {
                this.put();
            }
        });
    }

    /** Big again, or gone. */
    stop(): void {
        this.held = false;
        this.unwatch?.();
        this.unwatch = null;
    }

    /**
     * Where it belongs on this screen. Worked out again at every turn: left
     * from the full screen, it opens on a phone still turned, and that place
     * (240 px, halfway up once upright) must not stay.
     */
    put(): void {
        this.draw(this.clear(placedMiniBox(this.doc)));
    }

    /** Moved or sized by a finger; `save`: let go, its place kept. */
    move(box: MiniPlayerBox, save: boolean): void {
        const placed = clampMiniBox(box, readMiniViewport(this.doc));
        this.held = !save;
        if (save) {
            saveMiniBox(readMiniStorage(this.doc), placed);
        }
        this.draw(save ? this.clear(placed) : placed);
    }

    private clear(box: MiniPlayerBox): MiniPlayerBox {
        const { width, height } = readMiniViewport(this.doc);
        const { y } = clearMiniDesktopRect(
            { ...box, height: miniHeight(box.width) },
            this.bars.elements().map((bar) => bar.getBoundingClientRect()),
            { left: 0, top: 0, width, height }
        );
        this.raised = y !== box.y;
        return { ...box, y };
    }
}
