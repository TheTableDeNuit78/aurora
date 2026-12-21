/** What a card says of itself, enough to know a film and name it. */
export interface GridFlightSource {
    readonly xtream_id?: unknown;
    readonly stream_id?: unknown;
    readonly id?: unknown;
    readonly series_id?: unknown;
    readonly is_series?: unknown;
    readonly type?: unknown;
}

function isSeries(item: GridFlightSource): boolean {
    const flag = item.is_series;
    return (
        item.series_id != null ||
        item.type === 'series' ||
        flag === true ||
        flag === 1 ||
        flag === '1'
    );
}

/**
 * D604 (`PosterFlight`), without its flight since C150 c: the id of a film
 * card that hands its painted poster to the sheet it opens, on the old Films
 * card only (`auroraCards`). Null for a series — the old Series card handed
 * its sheet nothing — and for every other card.
 */
export function gridFlightKey(
    item: GridFlightSource,
    auroraCards: boolean
): string | null {
    if (!auroraCards || isSeries(item)) return null;
    const id = item.xtream_id ?? item.stream_id ?? item.id;
    return typeof id === 'number' || (typeof id === 'string' && id !== '')
        ? String(id)
        : null;
}

/**
 * The card's poster as it is now, for its sheet: the picture if it has
 * painted, or null — the sheet then keeps its own loading look.
 */
export function gridPaintedPoster(thumbnail: Element): string | null {
    const painted = thumbnail.querySelector<HTMLImageElement>(
        'img.stream-icon.is-loaded'
    );
    return painted ? painted.currentSrc || painted.src : null;
}
