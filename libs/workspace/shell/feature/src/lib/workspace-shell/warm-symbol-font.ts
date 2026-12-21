import type { Router } from '@angular/router';
import { warmPlayerChunk } from './warm-player-chunk';

/**
 * H26 4-6 (27 Nov 2026): the symbol of the sheets that none of the app's own
 * fonts draws — the rating chip's « ★ ». Familjen Grotesk carries Latin and
 * Latin Extended only (`apps/web/src/styles.scss`): Chromium takes it from a
 * font of the system (Segoe UI Symbol on Windows), looked up inside the
 * layout that first meets the glyph in that face. The first sheet after a
 * start laid out for 7.2 ms (films) and 7.9 ms (series), three
 * FontDataService replies inside, against 2.5 and 3.3 ms once its face was
 * known (traces of the 27 Nov 2026 build, 07:21-07:25).
 */
export const SHEET_SYMBOL_GLYPHS = '★';

/**
 * The rating chip's faces, 12px each (`meta-chip.component.scss`): 400 in a
 * sheet's head (`content-hero.component.scss`, `--meta-chip-rating-weight`),
 * 600 wherever a chip keeps its own weight. The weight is the face: the star
 * laid out at 600 only left the sheet's three replies where they were.
 */
export const SHEET_SYMBOL_FACES: ReadonlyArray<{
    readonly size: number;
    readonly weight: number;
}> = [
    { size: 12, weight: 400 },
    { size: 12, weight: 600 },
];

/**
 * Once the first screen has rendered and the page is idle, as the web
 * players (`warmPlayerChunk`): the sheets' symbol laid out once.
 */
export function warmSheetSymbols(
    router: Pick<Router, 'events' | 'navigated'>,
    doc: Document,
    schedule?: (run: () => void) => void
): void {
    // An undefined `schedule` takes warmPlayerChunk's own (idle, 1 s after).
    warmPlayerChunk(router, async () => warmSymbolFont(doc), schedule);
}

/**
 * Lays the symbols out once in each face, out of sight, then takes them
 * away: the system font is known from then on, and nothing stays in the page.
 */
export function warmSymbolFont(
    doc: Document,
    glyphs: string = SHEET_SYMBOL_GLYPHS,
    faces: ReadonlyArray<{ size: number; weight: number }> = SHEET_SYMBOL_FACES
): void {
    const probe = doc.createElement('span');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText =
        'position:fixed;left:-9999px;top:0;white-space:pre;pointer-events:none';
    for (const face of faces) {
        const part = doc.createElement('span');
        part.style.fontSize = `${face.size}px`;
        part.style.fontWeight = String(face.weight);
        part.textContent = glyphs;
        probe.appendChild(part);
    }
    doc.body.appendChild(probe);
    // Reading its width lays it out: the system font is looked up now.
    void probe.offsetWidth;
    probe.remove();
}
