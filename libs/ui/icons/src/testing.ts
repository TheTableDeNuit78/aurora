import { inject, provideEnvironmentInitializer } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import { catchError, throwError } from 'rxjs';
import { auroraIconSvg, provideAuroraIcons } from './lib/aurora-icons';

/** An icon as a spec compares it: its `<svg>`'s fill and drawing. */
export interface IconDrawing {
    readonly fill: string | null;
    readonly body: string;
}

function drawingOf(svg: Element): IconDrawing {
    return { fill: svg.getAttribute('fill'), body: svg.innerHTML };
}

/**
 * What an icon element draws, the same for both ways the app draws one:
 * `<mat-icon svgIcon>` (the registry's clone) and the plain `.mat-icon` spans
 * holding `auroraIconHtml` (grid-list's cards). Null when it holds no `<svg>`:
 * an empty icon, or the Material Icons font's ligature text that C99 A took
 * out. Compare it with {@link iconDrawing}.
 */
export function drawnIcon(element: Element | null): IconDrawing | null {
    const svg = element?.querySelector('svg');
    return svg ? drawingOf(svg) : null;
}

/**
 * The registry's drawing of a Material name, as the DOM serialises it — what
 * {@link drawnIcon} reads from an element that draws this icon. `star` and
 * `star_border` share a drawing and differ by their fill.
 */
export function iconDrawing(materialName: string): IconDrawing | null {
    const svg = auroraIconSvg(materialName);
    if (!svg) return null;
    const holder = document.createElement('div');
    holder.innerHTML = svg;
    return drawingOf(holder.firstElementChild as Element);
}

/**
 * An element's words with each `<mat-icon>` read as its registry name, in
 * its place (« play_arrow Play »), spaces folded — the order a spec checked
 * when the Material Icons font printed its ligature text there. Since C99 A
 * the icons are drawn and hold no text; the name comes from the
 * `data-mat-icon-name` MatIcon sets for `svgIcon`. An icon without a name
 * reads as nothing.
 */
export function textWithIconNames(element: Element | null | undefined): string {
    if (!element) return '';
    const copy = element.cloneNode(true) as Element;
    const icons = copy.matches('mat-icon')
        ? [copy]
        : Array.from(copy.querySelectorAll('mat-icon'));
    for (const icon of icons) {
        icon.textContent = ` ${icon.getAttribute('data-mat-icon-name') ?? ''} `;
    }
    return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Icon names the registry refused during the running test. */
const refused: string[] = [];

/**
 * The names the registry refused since the test started, forgotten once
 * read: a spec that asks for an unknown icon on purpose takes them here, so
 * {@link assertNoRefusedIcons} lets it pass.
 */
export function takeRefusedIconNames(): string[] {
    return refused.splice(0);
}

/**
 * Throws when the registry refused a name. In a TestBed, `<mat-icon svgIcon>`
 * hands an unknown name to Angular's `ErrorHandler`. For a template drawn by
 * `detectChanges` it is swallowed: no throw and no console line, only an
 * empty icon (C82 C, measured on 19 Nov. 2026 with no handler replaced, in
 * both the ESM and the CJS jest projects); other paths rethrow it, so it
 * cannot be counted on. Names computed in TypeScript
 * (`[svgIcon]="volumeIcon()"`) escape the template guard, so each spec that
 * renders one checks it here.
 */
export function assertNoRefusedIcons(): void {
    const names = takeRefusedIconNames();
    if (names.length > 0) {
        throw new Error(
            `<mat-icon svgIcon> asked for icons the registry does not hold: ` +
                `${names.join(', ')}. Map them in ` +
                `libs/ui/icons/src/lib/material-icon-names.ts.`
        );
    }
}

/** Registries already watched: a spec may install the helper twice. */
const watched = new WeakSet<MatIconRegistry>();

function watchRefusedIcons(): void {
    const registry = inject(MatIconRegistry);
    if (watched.has(registry)) return;
    watched.add(registry);
    const lookUp = registry.getNamedSvgIcon.bind(registry);
    registry.getNamedSvgIcon = (name: string, namespace = '') =>
        lookUp(name, namespace).pipe(
            catchError((error: unknown) => {
                refused.push(namespace ? `${namespace}:${name}` : name);
                return throwError(() => error);
            })
        );
}

function auroraIconTestProviders() {
    return [
        provideAuroraIcons(),
        provideEnvironmentInitializer(watchRefusedIcons),
    ];
}

let resetKeepsIcons = false;

/**
 * A spec that calls `TestBed.resetTestingModule()` itself (63 specs in the
 * projects that draw converted icons, 19 Nov. 2026) also drops what the
 * `beforeEach` below configured: its icons then render empty — silently, or
 * as the test's failure (IPTVnator's Stalker account dialog spec, gone with
 * its dialog since C531). So
 * the static reset the specs call gives the registry back. Angular's own
 * teardown resets the instance (`TestBedImpl.INSTANCE`), not this static: it
 * is left as it is, and the next test starts clean.
 */
function keepIconsAcrossSpecResets(): void {
    if (resetKeepsIcons) return;
    resetKeepsIcons = true;
    const reset = TestBed.resetTestingModule.bind(TestBed);
    TestBed.resetTestingModule = () => {
        const testBed = reset();
        TestBed.configureTestingModule({
            providers: auroraIconTestProviders(),
        });
        return testBed;
    };
}

/**
 * For a library's `test-setup.ts`: every TestBed gets the app's icon registry,
 * as `app.config.ts` gives it to the app, so a component drawing
 * `<mat-icon svgIcon>` renders its lucide `<svg>` in its specs too; and a
 * spec whose components ask for an icon the registry does not hold fails.
 */
export function installAuroraIconsInTests(): void {
    keepIconsAcrossSpecResets();
    beforeEach(() => {
        refused.length = 0;
        TestBed.configureTestingModule({
            providers: auroraIconTestProviders(),
        });
    });
    afterEach(assertNoRefusedIcons);
}
