import { Directive, DOCUMENT, ElementRef, inject, Input } from '@angular/core';
import { auroraIconSvg } from './aurora-icons';

/** Each name's `<svg>`, read once per page: every icon drawn is a clone. */
const DRAWN = new WeakMap<Document, Map<string, Element>>();

/**
 * The drawing `<mat-icon svgIcon>` gives a Material name: the `<svg>` carries
 * what `MatIconRegistry` sets on the ones it clones (the whole box, never
 * focusable), so it sits in a `.mat-icon` span as in a `<mat-icon>`. Null for
 * a name the registry does not know.
 */
function drawing(page: Document, materialName: string): Element | null {
    let kept = DRAWN.get(page);
    if (!kept) DRAWN.set(page, (kept = new Map()));
    const known = kept.get(materialName);
    if (known) return known;
    const svg = auroraIconSvg(materialName);
    if (!svg) return null;
    const holder = page.createElement('span');
    holder.innerHTML = svg.replace(
        '<svg ',
        '<svg fit="" height="100%" width="100%" ' +
            'preserveAspectRatio="xMidYMid meet" focusable="false" '
    );
    const icon = holder.firstElementChild as Element;
    kept.set(materialName, icon);
    return icon;
}

/**
 * Draws a Material name in a plain `.mat-icon` span, for a place that draws
 * many icons at once without a MatIcon each: grid-list's cards (R1, 18 Nov
 * 2026: a MatIcon per card cost 260 DOM mutations before the first page of
 * Films), the home page's rails. Through `[innerHTML]` the browser read the
 * same text again for every icon of every card: 110 to 160 times each time
 * Films or Series opened, a sixth of the wait (GitHub, 25 Dec 2026).
 * A name written in the template is drawn before the card joins the page.
 */
@Directive({ selector: '[libAuroraIcon]' })
export class AuroraIconDirective {
    private readonly host: HTMLElement =
        inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private readonly page = inject(DOCUMENT);

    @Input({ required: true })
    set libAuroraIcon(materialName: string) {
        const icon = drawing(this.page, materialName);
        this.host.replaceChildren(...(icon ? [icon.cloneNode(true)] : []));
    }
}
