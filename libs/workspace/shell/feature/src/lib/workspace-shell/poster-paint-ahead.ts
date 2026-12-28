/**
 * Posters as the provider sends them (lossy WebP), shorter than the card, so
 * cut on their sides. An odd height is another program: its colours, kept at
 * half size, have half a line too many.
 */
const CUT_POSTER =
    'data:image/webp;base64,UklGRmwBAABXRUJQVlA4IGABAACQJgCdASpWAcgBP83m8XO/uDOsoAgD8DmJaW7hd2EbQAtLZOQ99snIe+2TnER77zR5L7/7e+80dO9YcILtKgWS7Xi5OQ99snIe+2UDLxcnIe+2TkPgP0u14uTkPfbJziIuTkPfbJyHvwBAPfbJyHvtk5H/PJyHvtk5D325l+ntk5D32yciIHk5D32ych77ZjLT2ych77ZOQ+hfS7Xi5OQ99soGXi5OQ99snIfAfpdrxcnIe+2TnERcnIe+2TkPfgCAe+2TkPfbJyP+eTkPfbJyHvtzL9PbJyHvtk5EQPJyHvtk5D32zGWntk5D32ych9C+l2vFych77ZQMvFych77ZOQ+A/S7Xi5OQ99snOIi5OQ99snIe/AEA99snIe+2Tkf88nIe+2TkPfbmX6e2TkPfbJyIgeTkPfbJyHvrAAD+/4aesrE3DWg1Vvgy0g7T9KBAAAAAAAAAAAAAAAAAAAAA';
const ODD_POSTER =
    'data:image/webp;base64,UklGRmwBAABXRUJQVlA4IGABAACQJgCdASpWAcUBP83m8XO/uDOsoAgD8DmJaW7hd2EbQAtLZOQ99snIe+2TnER77zR5L7/7e+80dO9YcILtKgWS7Xi5OQ99snIe+2UDLxcnIe+2TkPgP0u14uTkPfbJziIuTkPfbJyHvwBAPfbJyHvtk5H/PJyHvtk5D325l+ntk5D32yciIHk5D32ych77ZjLT2ych77ZOQ+hfS7Xi5OQ99soGXi5OQ99snIfAfpdrxcnIe+2TnERcnIe+2TkPfgCAe+2TkPfbJyP+eTkPfbJyHvtzL9PbJyHvtk5EQPJyHvtk5D32zGWntk5D32ych9C+l2vFych77ZQMvFych77ZOQ+A/S7Xi5OQ99snOIi5OQ99snIe/AEA99snIe+2Tkf88nIe+2TkPfbmX6e2TkPfbJyIgeTkPfbJyHvrAAD+/4aesrE3DWg1Vvgy0g7T9KBAAAAAAAAAAAAAAAAAAAAA';
/** With a colour profile: Chromium keeps its colours together, not in three. */
const PROFILE_POSTER =
    'data:image/webp;base64,UklGRmYDAABXRUJQVlA4WAoAAAAgAAAAVQEAxwEASUNDUOABAAAAAAHgbGNtcwQgAABtbnRyUkdCIFhZWiAH4gADABQACQAOAB1hY3NwTVNGVAAAAABzYXdzY3RybAAAAAAAAAAAAAAAAAAA9tYAAQAAAADTLWhhbmSC4qhyi4o/9yU+uZLuJNauAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAApkZXNjAAAA/AAAACRjcHJ0AAABIAAAACJ3dHB0AAABRAAAABRjaGFkAAABWAAAACxyWFlaAAABhAAAABRnWFlaAAABmAAAABRiWFlaAAABrAAAABRyVFJDAAABwAAAACBnVFJDAAABwAAAACBiVFJDAAABwAAAACBtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUAAzAENtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAYAAAAcAEMAQwAwAABYWVogAAAAAAAA9tYAAQAAAADTLXNmMzIAAAAAAAEMQgAABd7///MlAAAHkwAA/ZD///uh///+TgAAA5oAAMAUWFlaIAAAAAAAAIPfAAA9vwAAAABYWVogAAAAAAAASr8AALE3AAAKtVhZWiAAAAAAAAAoOAAAEQoAAMh4cGFyYQAAAAAAAwAAAAJmaQAA8qcAAA1ZAAAT0AAACltWUDggYAEAAJAmAJ0BKlYByAE/zebxc7+4M6ygCAPwOYlpbuF3YRtAC0tk5D32ych77ZOcRHvvNHkvv/t77zR071hwgu0qBZLteLk5D32ych77ZQMvFych77ZOQ+A/S7Xi5OQ99snOIi5OQ99snIe/AEA99snIe+2Tkf88nIe+2TkPfbmX6e2TkPfbJyIgeTkPfbJyHvtmMtPbJyHvtk5D6F9LteLk5D32ygZeLk5D32ych8B+l2vFych77ZOcRFych77ZOQ9+AIB77ZOQ99snI/55OQ99snIe+3Mv09snIe+2TkRA8nIe+2TkPfbMZae2TkPfbJyH0L6Xa8XJyHvtlAy8XJyHvtk5D4D9LteLk5D32yc4iLk5D32ych78AQD32ych77ZOR/zych77ZOQ99uZfp7ZOQ99snIiB5OQ99snIe+sAAP7/hp6ysTcNaDVW+DLSDtP0oEAAAAAAAAAAAAAAAAAAAAA=';
/** As high as the card, the usual one: whole in some columns, cut in others. */
const POSTER =
    'data:image/webp;base64,UklGRpYBAABXRUJQVlA4IIoBAABwKwCdASpWAQECP83m8XO/uDOsoAgD8DmJaW7hd2EbQAtLZOQ99snIe+2TnER77zR5L7/7e+80dO9YcILtKgWS7Xi5OQ99snIe+2UDLxcnIe+2TkPgP0u14uTkPfbJziIuTkPfbJyHvwBAPfbJyHvtk5H/PJyHvtk5D325l+ntk5D32yciIHk5D32ych77ZjLT2ych77ZOQ+hfS7Xi5OQ99soGXi5OQ99snIfAfpdrxcnIe+2TnERcnIe+2TkPfgCAe+2TkPfbJyP+eTkPfbJyHvtzL9PbJyHvtk5EQPJyHvtk5D32zGWntk5D32ych9C+l2vFych77ZQMvFych77ZOQ+A/S7Xi5OQ99snOIi5OQ99snIe/AEA99snIe+2Tkf88nIe+2TkPfbmX6e2TkPfbJyIgeTkPfbJyHvtmMtPbJyHvtk5D6F9LteLk5D32ygZeLk5D32ych8B+l2vFych77Y4AAD+/4aesrE3DWg1Vvgy0g7T9KBAAAAAAAAAAAAAAAAAAAAAAAAA';
const POSTER_WITH_PROFILE =
    'data:image/webp;base64,UklGRpADAABXRUJQVlA4WAoAAAAgAAAAVQEAAAIASUNDUOABAAAAAAHgbGNtcwQgAABtbnRyUkdCIFhZWiAH4gADABQACQAOAB1hY3NwTVNGVAAAAABzYXdzY3RybAAAAAAAAAAAAAAAAAAA9tYAAQAAAADTLWhhbmSC4qhyi4o/9yU+uZLuJNauAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAApkZXNjAAAA/AAAACRjcHJ0AAABIAAAACJ3dHB0AAABRAAAABRjaGFkAAABWAAAACxyWFlaAAABhAAAABRnWFlaAAABmAAAABRiWFlaAAABrAAAABRyVFJDAAABwAAAACBnVFJDAAABwAAAACBiVFJDAAABwAAAACBtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUAAzAENtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAYAAAAcAEMAQwAwAABYWVogAAAAAAAA9tYAAQAAAADTLXNmMzIAAAAAAAEMQgAABd7///MlAAAHkwAA/ZD///uh///+TgAAA5oAAMAUWFlaIAAAAAAAAIPfAAA9vwAAAABYWVogAAAAAAAASr8AALE3AAAKtVhZWiAAAAAAAAAoOAAAEQoAAMh4cGFyYQAAAAAAAwAAAAJmaQAA8qcAAA1ZAAAT0AAACltWUDggigEAAHArAJ0BKlYBAQI/zebxc7+4M6ygCAPwOYlpbuF3YRtAC0tk5D32ych77ZOcRHvvNHkvv/t77zR071hwgu0qBZLteLk5D32ych77ZQMvFych77ZOQ+A/S7Xi5OQ99snOIi5OQ99snIe/AEA99snIe+2Tkf88nIe+2TkPfbmX6e2TkPfbJyIgeTkPfbJyHvtmMtPbJyHvtk5D6F9LteLk5D32ygZeLk5D32ych8B+l2vFych77ZOcRFych77ZOQ9+AIB77ZOQ99snI/55OQ99snIe+3Mv09snIe+2TkRA8nIe+2TkPfbMZae2TkPfbJyH0L6Xa8XJyHvtlAy8XJyHvtk5D4D9LteLk5D32yc4iLk5D32ych78AQD32ych77ZOR/zych77ZOQ99uZfp7ZOQ99snIiB5OQ99snIe+2Yy09snIe+2TkPoX0u14uTkPfbKBl4uTkPfbJyHwH6Xa8XJyHvtjgAAP7/hp6ysTcNaDVW+DLSDtP0oEAAAAAAAAAAAAAAAAAAAAAAAAA=';
/** One colour on nothing, one bit a point: it only has to be shrunk. */
const LOGO =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAASwAAAEsAQMAAABDsxw2AAAABlBMVEXwkCzwkCx9SgJpAAAAAXRSTlMAQObYZgAAADxJREFUeNrtyjENAAAIA7D5Nw0OCOEk7d0E4LEaaZqmaZqmaZqmaZqmaZqmaZqmaZqmaZqmaZqm7RvAUQORKAWFSpBU+gAAAABJRU5ErkJggg==';
/** As Direct shows them, 100 points wide: shrunk far less, and that is another program. */
const USUAL_LOGO =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGQAAAA4AQMAAAAxYM+bAAAABlBMVEUAAADwkCxTOizmAAAAAnRSTlMA/1uRIrUAAACISURBVHjavZKxEYAgFEPxLCwdgVEYTUdzFEewtOCMp/9/IHhHpf7uNQkkce6j64A9UwCwGPQAEI38RZiVppvWpHGd6gxCh9AohKyP5DEpiYwCtkJSRXujWBiohRmIBZNPND8oJFp+odZbWn/g33ISnBInWKXLyXMr3Bi3yU1XK+CF8HqqZb18J/fyXCK+lWOgAAAAAElFTkSuQmCC';

/** Where a card is, in the window: its edges are rarely whole pixels. */
export interface PosterPlace {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}
/** Until a list was seen in this window (`poster-places.ts`). */
const ANYWHERE: readonly PosterPlace[] = [
    { left: 0, top: 0, width: 196, height: 294 },
];

/**
 * A card of Films and Series, as `grid-list-aurora.scss` draws it: another
 * frame would be another drawing program.
 */
const FRAME =
    'position:absolute;box-sizing:border-box;border:1px solid #24242e;border-radius:14px;overflow:hidden;isolation:isolate;background:#1a1a22';
/**
 * Drawn for real, so on the page and over everything (what is covered is not
 * drawn), but too faint for any screen to show.
 */
const BOX =
    'position:fixed;inset:0;z-index:2147483647;pointer-events:none;opacity:.001;will-change:opacity;contain:layout paint';
/**
 * From six stroked concave paths on, Chromium paints a whole layer with
 * multisampling (`LayerTreeHostImpl::GetMSAASampleCountForRaster`), and each
 * of its rectangles with other programs. The list has them: so must the box,
 * or it gets ready programs that the list never asks for.
 */
const STROKES = 6;
const SVG = 'http://www.w3.org/2000/svg';

function strokes(doc: Document): SVGElement {
    const drawing = doc.createElementNS(SVG, 'svg');
    drawing.setAttribute('viewBox', '0 0 8 8');
    drawing.style.cssText =
        'position:absolute;right:0;bottom:0;width:8px;height:8px';
    for (let n = 0; n < STROKES; n++) {
        const path = doc.createElementNS(SVG, 'path');
        path.setAttribute('d', 'M1 1H7L4 4L7 7H1');
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', '#fff');
        drawing.append(path);
    }
    return drawing;
}

type Paint = (frame: HTMLElement) => Promise<void> | void;

/** A card still waiting for its poster: `.grid-poster-initials`. */
const waiting: Paint = (frame) => {
    const back = frame.ownerDocument.createElement('span');
    back.style.cssText =
        'position:absolute;inset:0;z-index:-1;background:linear-gradient(140deg,#223,#112)';
    frame.append(back);
};

/** `cut`: a hair off its four sides, so that it is held inside its edges. */
const poster =
    (src: string, opacity = 1, cut = false): Paint =>
    async (frame) => {
        const picture = frame.ownerDocument.createElement('img');
        picture.alt = '';
        picture.style.cssText = `display:block;width:100%;height:100%;object-fit:cover;opacity:${opacity}`;
        if (cut) picture.style.setProperty('object-view-box', 'inset(1%)');
        picture.src = src;
        await picture.decode();
        frame.append(picture);
    };

/** The HDR tag of a card: `.grid-card-tag--hdr`. */
const hdrTag: Paint = (frame) => {
    const tag = frame.ownerDocument.createElement('span');
    tag.textContent = 'HDR';
    tag.style.cssText =
        'position:absolute;top:6px;right:6px;padding:2px 5px;border-radius:4px;color:#1a1400;font-size:9.5px;font-weight:700;line-height:1;background:linear-gradient(120deg,#f0902c,#ffca5c)';
    frame.append(tag);
};

/** Two things half seen together: painted apart, laid down as one picture. */
const halfSeen: Paint = (frame) => {
    const group = frame.ownerDocument.createElement('span');
    group.style.cssText = 'position:absolute;inset:30px;opacity:.5';
    for (const [inset, color] of [
        [0, '#f0902c'],
        [12, '#6a5cff'],
    ]) {
        const one = frame.ownerDocument.createElement('span');
        one.style.cssText = `position:absolute;inset:${inset}px;background:${color}`;
        group.append(one);
    }
    frame.append(group);
};

/** How far a film was watched: `app-progress-capsule`. */
const progress: Paint = (frame) => {
    const bar = frame.ownerDocument.createElement('span');
    bar.style.cssText =
        'position:absolute;bottom:0;left:0;right:0;height:5px;overflow:hidden;background:rgba(255,255,255,.2)';
    const fill = frame.ownerDocument.createElement('span');
    fill.style.cssText =
        'display:block;width:40%;height:100%;border-radius:0 2px 2px 0;background:linear-gradient(90deg,#6a5cff,#ff6cab)';
    bar.append(fill);
    frame.append(bar);
};

/**
 * 5-DIRECT-1RE-TUILE-SOULEVEE-190MS-F8 (Hugo, 28 Dec 2026): a piece of the
 * window itself, not a card. In Direct, the star of the first tile raised under
 * the mouse is the sixth stroke of its layer (`STROKES`): the whole window is
 * painted again, the other way, and the first wheel back up held one picture
 * for 94 to 121 ms, its programs being made ready. In a corner, on whole
 * pixels: at a card's place, the cut would be another program.
 */
const piece =
    (style: string, inside?: Paint): Paint =>
    (frame) => {
        frame.style.cssText = `position:absolute;top:0;left:0;${style}`;
        return inside?.(frame);
    };

/** A provider's logo, whole in its cell. */
const logo =
    (src: string): Paint =>
    async (frame) => {
        await poster(src)(frame);
        (frame.lastElementChild as HTMLElement).style.objectFit = 'contain';
    };

/**
 * One drawing for each program that the first wheel down Films, then the first
 * tile raised in Direct, asked for, and no more.
 */
const PAINTS: readonly Paint[] = [
    // The usual one first: what the wheel stops starts again from here.
    poster(POSTER),
    // From elsewhere than TMDB (one French film in sixteen), in any size: cut
    // both ways, which none of the others is.
    poster(POSTER, 1, true),
    waiting,
    poster(CUT_POSTER),
    poster(ODD_POSTER),
    poster(PROFILE_POSTER),
    hdrTag,
    halfSeen,
    poster(POSTER_WITH_PROFILE),
    // A film already seen: `.grid-card--seen`.
    poster(POSTER, 0.55),
    progress,
    // The window's own halo (`--app-shell-gradient`).
    piece(
        'width:196px;height:120px;background:radial-gradient(115px 64px at 8% -12%,rgba(124,92,255,.2),transparent 60%)'
    ),
    // The mask of Direct's halos (`_live-tiles-page.scss`).
    piece(
        'width:196px;height:120px;background:#2a2440;mask-image:linear-gradient(180deg,transparent,#000 40px)'
    ),
    // A provider's logo of 300 points: shrunk nine times.
    piece('width:44px;height:44px', poster(LOGO)),
    piece(
        'box-sizing:border-box;width:44px;height:44px;padding:0 10px 10px 0;border-radius:12px;overflow:hidden',
        poster(LOGO)
    ),
    // The same, round at the top only: a cell cut by the foot of its page.
    piece(
        'box-sizing:border-box;width:44px;height:44px;padding:0 10px 10px 0;border-radius:12px 12px 0 0;overflow:hidden',
        poster(LOGO)
    ),
    // Both again with a logo of the usual size.
    piece(
        'width:44px;height:44px;border-radius:12px;overflow:hidden',
        logo(USUAL_LOGO)
    ),
    piece(
        'width:44px;height:44px;border-radius:12px 12px 0 0;overflow:hidden',
        logo(USUAL_LOGO)
    ),
];

// The PC only (`warmPosterPaint`): Electron has `requestIdleCallback`.
const nextIdle = () =>
    new Promise<void>((done) =>
        requestIdleCallback(() => done(), { timeout: 5000 })
    );
const nextPicture = () =>
    new Promise<void>((done) => requestAnimationFrame(() => done()));

/**
 * 5-MOLETTE-FILMS-1RE-DESCENTE-CARTE-F8 (Hugo, 26 Dec 2026): the first wheel
 * down Films after a launch held one picture for 75 to 122 ms. The graphics
 * card was getting its drawing programs ready, 35 ms each, for what no screen
 * had shown yet: every one of `PAINTS`. Electron keeps none of them from one
 * launch to the next. So each is drawn once at rest, one idle moment and two
 * pictures each, then dropped, at `places`: a poster is cut to the pixel, and
 * another cut is another program. `stopped`: the list moves, it comes first.
 */
export async function paintPostersAhead(
    doc: Document,
    places: readonly PosterPlace[] = ANYWHERE,
    stopped: () => boolean = () => false,
    paints: readonly Paint[] = PAINTS,
    idle: () => Promise<void> = nextIdle,
    picture: () => Promise<void> = nextPicture
): Promise<void> {
    const box = doc.createElement('div');
    box.style.cssText = BOX;
    box.inert = true;
    box.setAttribute('aria-hidden', 'true');
    for (const paint of paints) {
        if (stopped()) break;
        try {
            const frames = places.map(({ left, top, width, height }) => {
                const frame = doc.createElement('div');
                frame.style.cssText = `${FRAME};left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
                return frame;
            });
            await Promise.all(frames.map((frame) => paint(frame)));
            await idle();
            if (stopped()) break;
            box.replaceChildren(...frames, strokes(doc));
            doc.body.append(box);
            await picture();
            await picture();
        } catch {
            // The first wheel draws this one, as before.
        }
    }
    box.remove();
}
