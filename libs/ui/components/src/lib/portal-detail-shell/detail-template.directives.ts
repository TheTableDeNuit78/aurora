import { Directive, TemplateRef, inject } from '@angular/core';

/**
 * Structural template markers used by PortalDetailShellComponent.
 *
 * Hosts wrap their hero chips/meta/actions markup in these templates so the
 * shell can stamp the same content twice: once into the hero (browse state)
 * and once into the About block (watch state). A projected node can only
 * appear once, a TemplateRef can be stamped any number of times.
 */
@Directive({
    selector: '[appDetailTags]',
    standalone: true,
})
export class DetailTagsTemplateDirective {
    readonly templateRef = inject(TemplateRef);
}

@Directive({
    selector: '[appDetailMeta]',
    standalone: true,
})
export class DetailMetaTemplateDirective {
    readonly templateRef = inject(TemplateRef);
}

/**
 * The cast and crew lines — the old Aurora's « Réalisation : » / « Avec : ».
 * Stamped under the description, before the actions; `appDetailMeta` keeps
 * what follows the actions (a download's file size, Kinopoisk, fallback facts).
 */
@Directive({
    selector: '[appDetailCredits]',
    standalone: true,
})
export class DetailCreditsTemplateDirective {
    readonly templateRef = inject(TemplateRef);
}

@Directive({
    selector: '[appDetailActions]',
    standalone: true,
})
export class DetailActionsTemplateDirective {
    readonly templateRef = inject(TemplateRef);
}

/**
 * What follows the title on its line — the old Aurora's « Title (2026) ».
 * Stamped beside the heading, not inside it, so the heading's accessible
 * name stays the title alone.
 */
@Directive({
    selector: '[appDetailTitleSuffix]',
    standalone: true,
})
export class DetailTitleSuffixTemplateDirective {
    readonly templateRef = inject(TemplateRef);
}

/**
 * What the old Aurora put on the line under the title — a series' star
 * (`.titleFav`, a flex box inside its `h1`, so on a line of its own).
 * Stamped in the hero only: in the watch state, like the actions, it is gone.
 */
@Directive({
    selector: '[appDetailTitleAfter]',
    standalone: true,
})
export class DetailTitleAfterTemplateDirective {
    readonly templateRef = inject(TemplateRef);
}
