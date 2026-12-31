import {
    computed,
    DOCUMENT,
    effect,
    inject,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import {
    followMedia,
    onceDrawn,
    touchPhone,
    WorkspaceShellContextDrawerService,
} from '@iptvnator/workspace/shell/util';
import { CONTEXT_DRAWER_MEDIA } from './components/workspace-shell-context-sidebar/drawer-layout';

/** The drawer's slide (`workspace-shell-context-sidebar.component.scss`). */
export const DRAWER_SLIDE_MS = 200;

export interface CategoryPageAhead {
    /** The column is that page: closed, it waits off the screen, drawn. */
    readonly ahead: Signal<boolean>;
    /** That page is out of reach: neither touched, nor focused, nor read. */
    readonly away: Signal<boolean>;
}

/**
 * Direct's categories on a phone, a page its button slides in
 * (5-TEL-DIRECT-CATEGORIES-141MS-F1). `visibility` and `inert` are inherited:
 * changed with the opening, on its 369 lines and on the page they cover, they
 * restyled both before its first picture. The lines keep their own visibility
 * (`.category-page--ahead`), and `inert` follows once the page is seen, then
 * once it has slid away: in between, nothing can be reached yet. Seen: the
 * slide starts off the screen, its first picture shows nothing of the page.
 *
 * Called in an injection context.
 */
export function categoryPageAhead(
    showcase: Signal<boolean>
): CategoryPageAhead {
    const view = inject(DOCUMENT).defaultView;
    const { isOpen } = inject(WorkspaceShellContextDrawerService);
    const { fixedLead } = inject(CatalogShowcaseLayoutService);
    const phone = touchPhone();
    // Wider, the column stays in the page.
    const drawer = followMedia(CONTEXT_DRAWER_MEDIA);
    const ahead = computed(
        () => showcase() && fixedLead() && phone() && drawer()
    );
    const reached = signal(false);
    effect((onCleanup) => {
        const open = isOpen();
        if (!view || open === untracked(reached)) return;
        if (open) {
            let callOff = onceDrawn(view, () => {
                callOff = onceDrawn(view, () => reached.set(true));
            });
            onCleanup(() => callOff());
            return;
        }
        const slid = view.setTimeout(() => reached.set(false), DRAWER_SLIDE_MS);
        onCleanup(() => view.clearTimeout(slid));
    });
    return { ahead, away: computed(() => ahead() && !reached()) };
}
