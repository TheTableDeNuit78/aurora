/**
 * Hears a scroller's gesture without its template
 * (5-GUIDE-DEFILE-SANS-REVERIFIER-F7): a listener written there marks the
 * guide and every component above it dirty, so each step of a scroll checked
 * the whole page again. Heard here, only a signal that changes asks for a
 * check. Not passive, it may hold back what the page does with the gesture.
 * Returns the cleanup.
 */
export function epgListen<K extends 'scroll' | 'wheel'>(
    scroller: HTMLElement,
    gesture: K,
    heard: (event: HTMLElementEventMap[K]) => void,
    passive = true
): () => void {
    scroller.addEventListener(gesture, heard, { passive });
    return () => scroller.removeEventListener(gesture, heard);
}
