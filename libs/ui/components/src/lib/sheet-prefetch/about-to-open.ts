import { SHEET_PREFETCH_DWELL_MS } from './sheet-prefetch.directive';

/**
 * Tells which channel of a list is about to be opened, a row or a tile: the
 * one the mouse has rested on for 0.15 s, as for a card's sheet, and once more
 * as its button goes down, before the click
 * (5-DIRECT-PROGRAMME-AUTRE-CHAINE-DEUX-IMAGES-F8). One only going past, under
 * the mouse or under the wheel, is not told.
 *
 * One listener for the whole list, the element's own: its channels are born
 * again at each turn of the wheel, and an Angular listener would redraw the
 * list every time the mouse crosses one.
 *
 * `channel` is their element's name; `tell` is given its place among those
 * drawn. Returns what ends it.
 */
export function listenAboutToOpen(
    pane: HTMLElement,
    channel: string,
    tell: (place: number) => void
): () => void {
    let under: Element | null = null;
    let rest: ReturnType<typeof setTimeout> | undefined;

    const say = (element: Element): void => {
        const drawn = element.parentElement?.getElementsByTagName(channel);
        const place = Array.from(drawn ?? []).indexOf(element);
        if (place >= 0) tell(place);
    };
    const mouseOn = (event: PointerEvent): Element | null =>
        event.pointerType !== 'touch' && event.target instanceof Element
            ? event.target.closest(channel)
            : null;
    const cross = (event: PointerEvent): void => {
        const element = mouseOn(event);
        if (element === under) return;
        under = element;
        clearTimeout(rest);
        if (element)
            rest = setTimeout(() => say(element), SHEET_PREFETCH_DWELL_MS);
    };
    const leave = (): void => {
        under = null;
        clearTimeout(rest);
    };
    const press = (event: PointerEvent): void => {
        const element = event.button === 0 ? mouseOn(event) : null;
        if (!element) return;
        clearTimeout(rest);
        say(element);
    };

    pane.addEventListener('pointerover', cross);
    pane.addEventListener('pointerleave', leave);
    pane.addEventListener('pointerdown', press);
    return () => {
        clearTimeout(rest);
        pane.removeEventListener('pointerover', cross);
        pane.removeEventListener('pointerleave', leave);
        pane.removeEventListener('pointerdown', press);
    };
}
