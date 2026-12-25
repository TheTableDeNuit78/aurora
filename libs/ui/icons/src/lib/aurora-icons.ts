import {
    EnvironmentProviders,
    inject,
    provideEnvironmentInitializer,
} from '@angular/core';
import { MatIconRegistry } from '@angular/material/icon';
import { DomSanitizer } from '@angular/platform-browser';
import { LUCIDE_ICON_BODIES } from './lucide-icon-bodies';
import {
    FILLED_MATERIAL_ICONS,
    MATERIAL_TO_LUCIDE,
} from './material-icon-names';

/**
 * Every Material Icons name the app may ask `<mat-icon svgIcon>` for, sorted.
 * The registry knows these and no other.
 */
export const AURORA_ICON_NAMES: readonly string[] =
    Object.keys(MATERIAL_TO_LUCIDE).sort();

/**
 * The `<svg>` drawn for a Material Icons name: the lucide icon of
 * `MATERIAL_TO_LUCIDE`, stroked as lucide (and the former Aurora) draws it —
 * `currentColor`, 2 units wide on its 24-unit grid, round caps and joins — and
 * filled only where Material's meaning is the fill. Material sizes it to the
 * `<mat-icon>` box (width and height 100%). It is a block (`display`, an SVG
 * presentation attribute, so any stylesheet still wins): left inline, it sat on
 * the text baseline, 1 to 2 px below the top of its box, and a button's icon
 * (`min-height: fit-content` in Angular Material) grew 2 px taller than the
 * ligature it replaced (fenêtre 5, 20 Nov 2026). Null for a name it does not
 * know.
 */
export function auroraIconSvg(materialName: string): string | null {
    // Own keys only: `constructor` or `toString` are not icons.
    const lucide = Object.prototype.hasOwnProperty.call(
        MATERIAL_TO_LUCIDE,
        materialName
    )
        ? MATERIAL_TO_LUCIDE[materialName]
        : undefined;
    if (!lucide) return null;
    const fill = FILLED_MATERIAL_ICONS.has(materialName)
        ? 'currentColor'
        : 'none';
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" display="block" ' +
        `fill="${fill}" stroke="currentColor" stroke-width="2" ` +
        'stroke-linecap="round" stroke-linejoin="round">' +
        `${LUCIDE_ICON_BODIES[lucide]}</svg>`
    );
}

/**
 * Registers the lucide drawing of every name of `AURORA_ICON_NAMES` under its
 * Material name, so `<mat-icon svgIcon="close" />` draws lucide's X. The
 * literals are this library's own constants, hence trusted.
 */
export function registerAuroraIcons(
    registry: MatIconRegistry,
    sanitizer: DomSanitizer
): void {
    for (const name of AURORA_ICON_NAMES) {
        registry.addSvgIconLiteral(
            name,
            sanitizer.bypassSecurityTrustHtml(auroraIconSvg(name) as string)
        );
    }
}

/** Fills the registry of the injector it runs in (see `provideAuroraIcons`). */
export function initAuroraIcons(): void {
    registerAuroraIcons(inject(MatIconRegistry), inject(DomSanitizer));
}

/**
 * The app's icons (choice C82 C, Hugo, 19 Nov 2026 at 17:12; C85 B): fills
 * Angular Material's icon registry once, when the injector starts. Templates
 * then name their icon with `svgIcon`, by its Material name.
 */
export function provideAuroraIcons(): EnvironmentProviders {
    return provideEnvironmentInitializer(initAuroraIcons);
}
