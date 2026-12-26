import { EpgProgram } from '@iptvnator/shared/interfaces';
import { observeEpgPageReturn } from '../epg-page-return';
import { programsFocusKey } from '../epg-timeline/epg-timeline-scroll.controller';

export interface EpgListScrollDeps {
    /** The scrollable `.g-list` element (undefined before first render). */
    readonly list: () => HTMLElement | undefined;
    /** Whether the viewed day is today (auto-focus/now-strip are today-only). */
    readonly isViewToday: () => boolean;
    /** Toggle the sticky now-strip's visibility. */
    readonly setNowStripVisible: (visible: boolean) => void;
    /** Whether the loaded window has any programme airing today. */
    readonly hasProgramsToday: () => boolean;
    /** Commit today as the viewed day (emits `selectedDateChange`). */
    readonly commitToday: () => void;
    /** Run once the render under way or asked for is done, before its paint. */
    readonly afterRender: (run: () => void) => void;
}

/**
 * Vertical-list scroll behaviour extracted from the component: auto-focus the
 * on-air row when a channel's EPG (re)loads, keep the sticky "now" strip in sync
 * with scroll position, and reset scroll on day changes. The vertical analogue
 * of the timeline's `TimelineScrollController`.
 */
export class EpgListScrollController {
    private autoScrollKey: string | null = null;
    private lastList: HTMLElement | null = null;
    private lastChannelKey: string | null = null;
    /** Where the last focus left the list; null once it glides elsewhere. */
    private placedTop: number | null = null;
    /** The on-air row was on screen when the list last moved. */
    private leftOnNow = true;
    /** It is off screen, today: what the now-strip says. */
    private nowAway = false;

    constructor(private readonly deps: EpgListScrollDeps) {}

    /**
     * Scroll the on-air row into view once per channel/EPG (re)load. Keyed by
     * the FULL programme-set identity (`programsFocusKey`, like the timeline) —
     * stable across day navigation, 30s now-ticks, and programme rollovers, so
     * the viewport is never yanked out from under the user. A *new* list
     * element under an unchanged key means the body was unmounted and
     * remounted (the inline panel was collapsed and re-expanded), which resets
     * scrollTop to 0 — restore the now-row instead of stranding the user at
     * the top of the day.
     *
     * When a NEW programme set arrives while the user is parked on another day
     * (a channel switch), commit today first — otherwise the new channel opens
     * on the stale day, possibly with nothing to show (timeline parity).
     *
     * `channelKey` names the channel, when the host can: another set for the
     * same one is its provider's guide taking over from this PC's
     * (5-CHAINE-OUVERTE-PROGRAMME-DU-PC-F5). A list the user moved stays
     * where it is, and a day they chose stays too.
     */
    maybeAutoScroll(
        list: HTMLElement | undefined,
        programs: readonly EpgProgram[],
        today: boolean,
        channel: string,
        channelKey: string | null = null
    ): void {
        const setKey = programsFocusKey(programs);
        if (!setKey) {
            return;
        }
        const key = `${channel}|${setKey}`;
        if (key === this.autoScrollKey) {
            if (!list) {
                return;
            }
            if (list !== this.lastList) {
                this.lastList = list;
                // Another copy of the channel can carry the same programmes.
                this.lastChannelKey = channelKey;
                this.focusNowAfterRender();
            } else {
                // No scroll — but keep the now-strip honest: layout can change
                // without scroll events (panel resize, rows re-render), and a
                // non-scrollable list never fires scroll to self-correct.
                this.updateNowStrip();
            }
            return;
        }
        const sameChannel = !!channelKey && channelKey === this.lastChannelKey;
        if (sameChannel && list && list === this.lastList) {
            this.autoScrollKey = key;
            if (today && list.scrollTop === this.placedTop) {
                // Untouched: back on the on-air row, however many rows the
                // other guide has above it.
                this.focusNowAfterRender();
            } else {
                this.deps.afterRender(() => this.updateNowStrip());
            }
            return;
        }
        // New programme set. Only take over when today actually has
        // programmes; otherwise leave the user's day navigation alone (and
        // don't store the key, so a later fuller load retries).
        if (!this.deps.hasProgramsToday()) {
            return;
        }
        this.autoScrollKey = key;
        this.lastList = list ?? null;
        this.lastChannelKey = channelKey;
        if (!today && !sameChannel) {
            this.deps.commitToday();
        }
        this.focusNowAfterRender();
    }

    /**
     * Back on the on-air row when the list's page, kept aside by the
     * mini-player, comes back with its scroll at 0: the timeline's
     * `observeReturn`. Another day chosen stays, from its first programme.
     */
    observeReturn(list: HTMLElement): () => void {
        let leftOnToday = false;
        return observeEpgPageReturn(list, {
            left: () => {
                leftOnToday = this.deps.isViewToday();
            },
            returned: () => {
                if (this.deps.isViewToday()) {
                    this.scrollNowIntoView(false);
                    this.updateNowStrip();
                } else if (leftOnToday) {
                    // Midnight passed meanwhile: today's rows come first.
                    this.showToday();
                }
            },
        });
    }

    /**
     * DEFAUT-GUIDE-RESTE-SUR-LA-VEILLE-F8: midnight passed on a list open on
     * today. Left on the on-air row, it goes on with it, even once that row
     * went off screen by itself; one the user moved stays where it is.
     */
    goOnToToday(): void {
        if (this.leftOnNow || !this.nowAway) {
            this.showToday();
        }
    }

    private showToday(): void {
        if (!this.deps.hasProgramsToday()) {
            return;
        }
        this.deps.commitToday();
        this.focusNowAfterRender();
    }

    /** The list moved, by the user or by a focus. */
    onScroll(): void {
        this.updateNowStrip();
        this.leftOnNow = !this.nowAway;
    }

    /**
     * Scroll to the now-row after the render, before its paint: a frame later,
     * each channel opened would first show the top of its day. Public for the
     * toolbar "Now" jump: committing today re-renders the rows, so a
     * synchronous DOM query would still see the previous day's rows and find
     * no now-row.
     */
    focusNowAfterRender(animate = false): void {
        this.deps.afterRender(() => {
            this.scrollNowIntoView(animate);
            this.placedTop = animate
                ? null
                : (this.deps.list()?.scrollTop ?? null);
            this.updateNowStrip();
            this.leftOnNow = true;
        });
    }

    scrollNowIntoView(animate: boolean): void {
        const list = this.deps.list();
        const nowRow = this.nowRowElement(list);
        if (list && nowRow) {
            // Rect-based, relative to the scroller itself: `offsetTop` is
            // measured against the nearest *positioned* ancestor, which is
            // outside the list (the rows/list are not positioned), so it would
            // include the player above and scroll to a wildly wrong spot.
            const listRect = list.getBoundingClientRect();
            const rowRect = nowRow.getBoundingClientRect();
            const top = list.scrollTop + (rowRect.top - listRect.top) - 8;
            list.scrollTo({
                top: Math.max(0, top),
                behavior: animate ? 'smooth' : 'auto',
            });
        }
    }

    resetListScroll(): void {
        const list = this.deps.list();
        if (list) {
            list.scrollTop = 0;
        }
        this.leftOnNow = false;
        this.deps.setNowStripVisible(false);
    }

    /** Show the condensed now-strip only when the on-air row is scrolled away. */
    updateNowStrip(): void {
        this.nowAway = this.deps.isViewToday() && this.isNowRowAway();
        this.deps.setNowStripVisible(this.nowAway);
    }

    private isNowRowAway(): boolean {
        const list = this.deps.list();
        const nowRow = this.nowRowElement(list);
        if (!list || !nowRow) {
            return false;
        }
        // A list that doesn't scroll can't have scrolled the row away — and it
        // also never fires scroll events to clear a stale strip.
        if (list.scrollHeight <= list.clientHeight) {
            return false;
        }
        // Rect-based for the same reason as scrollNowIntoView.
        const listRect = list.getBoundingClientRect();
        const rowRect = nowRow.getBoundingClientRect();
        // Shorter than a row, the panel is still unfolding: the row waits at
        // its top, and no scroll event would clear a strip shown meanwhile.
        if (rowRect.height <= 0 || list.clientHeight < rowRect.height) {
            return false;
        }
        const visible =
            Math.min(rowRect.bottom, listRect.bottom) -
            Math.max(rowRect.top, listRect.top);
        return visible / rowRect.height < 0.5;
    }

    private nowRowElement(list: HTMLElement | undefined): HTMLElement | null {
        return (
            list?.querySelector<HTMLElement>('.g-row[data-when="now"]') ?? null
        );
    }
}
