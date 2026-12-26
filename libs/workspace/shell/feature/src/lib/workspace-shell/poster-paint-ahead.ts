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

/**
 * A card of Films and Series, as `grid-list-aurora.scss` draws it: another
 * frame would be another drawing program.
 */
const FRAME =
    'position:relative;box-sizing:border-box;width:100%;aspect-ratio:2/3;border:1px solid #24242e;border-radius:14px;overflow:hidden;isolation:isolate;background:#1a1a22';
/**
 * Drawn for real, so on the page and over everything (what is covered is not
 * drawn), but too faint for any screen to show.
 */
const BOX =
    'position:fixed;top:0;left:0;z-index:2147483647;width:196px;opacity:.001;will-change:opacity;contain:layout paint';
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

const poster =
    (src: string): Paint =>
    async (frame) => {
        const picture = frame.ownerDocument.createElement('img');
        picture.alt = '';
        picture.style.cssText =
            'display:block;width:100%;height:100%;object-fit:cover';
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

/** One drawing for each program the first wheel asked for, and no more. */
const PAINTS: readonly Paint[] = [
    waiting,
    poster(CUT_POSTER),
    poster(ODD_POSTER),
    poster(PROFILE_POSTER),
    hdrTag,
    halfSeen,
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
 * pictures each, then dropped.
 */
export async function paintPostersAhead(
    doc: Document,
    paints: readonly Paint[] = PAINTS,
    idle: () => Promise<void> = nextIdle,
    picture: () => Promise<void> = nextPicture
): Promise<void> {
    // THROWAWAY (window 8, 26 Dec 2026), never on master.
    const dit = globalThis as unknown as { __f8Ordre?: 'avec' | 'sans' };
    while (!dit.__f8Ordre) await new Promise((ok) => setTimeout(ok, 50));
    const suivi = {
        a: 0,
        de: performance.now(),
        fini: false,
        pire: 0,
        rates: 0,
        sans: dit.__f8Ordre === 'sans',
    };
    Object.assign(globalThis, { __f8Boite: suivi });
    let avant = performance.now();
    const tour = () => {
        const t = performance.now();
        suivi.pire = Math.max(suivi.pire, t - avant);
        avant = t;
        if (!suivi.fini) requestAnimationFrame(tour);
    };
    requestAnimationFrame(tour);
    const finir = () => {
        suivi.a = performance.now();
        setTimeout(() => (suivi.fini = true), 500);
    };
    if (suivi.sans) {
        await new Promise((ok) => setTimeout(ok, 1000));
        finir();
        return;
    }
    const box = doc.createElement('div');
    box.style.cssText = BOX;
    box.inert = true;
    box.setAttribute('aria-hidden', 'true');
    for (const paint of paints) {
        try {
            const frame = doc.createElement('div');
            frame.style.cssText = FRAME;
            await paint(frame);
            await idle();
            box.replaceChildren(frame, strokes(doc));
            doc.body.append(box);
            await picture();
            await picture();
        } catch {
            suivi.rates++;
        }
    }
    box.remove();
    finir();
}
