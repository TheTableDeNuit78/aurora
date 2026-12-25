import { Injectable } from '@angular/core';
import { ɵSharedStylesHost as SharedStylesHost } from '@angular/platform-browser';

/**
 * A page left keeps its stylesheets for the next time.
 *
 * Angular takes them away with the last component that uses them and puts
 * them back when it returns: from the home to Films, 22 sheets left and 27
 * came in, and the browser matched the whole window's styles again.
 *
 * Only what the settings bring with a `:has()` still leaves with them: kept,
 * those sheets alone cost every other page 34 ms at each change (GitHub,
 * run 51717674569); all the others together cost nothing.
 */
@Injectable()
export class KeptPageStyles extends SharedStylesHost {
    private readonly known = new Set<string>();
    private readonly leaving = new Set<string>();

    override addStyles(styles: string[], urls?: string[]): void {
        for (const style of styles) {
            if (this.known.has(style)) {
                continue;
            }
            this.known.add(style);
            if (
                style.includes(':has(') &&
                window.location.href.includes('/settings')
            ) {
                this.leaving.add(style);
            }
        }
        super.addStyles(styles, urls);
    }

    override removeStyles(styles: string[], urls?: string[]): void {
        super.removeStyles(
            styles.filter((style) => this.leaving.has(style)),
            urls
        );
    }
}
