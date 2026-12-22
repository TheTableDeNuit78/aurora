import {
    afterNextRender,
    computed,
    DestroyRef,
    Directive,
    effect,
    ElementRef,
    inject,
    Injector,
    input,
    signal,
    Signal,
    untracked,
} from '@angular/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    SheetUnderBarService,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { MiniPlayerClient, MiniPlayerService } from '@iptvnator/ui/playback';
import { UnifiedCollectionDetailContext } from './unified-collection-detail.directive';

/** One title's sheet: in place of the list, or aside, off the page. */
export interface CollectionSheet {
    readonly key: number;
    readonly aside: boolean;
    readonly context: UnifiedCollectionDetailContext;
}

interface AsideSheet extends CollectionSheet {
    /** The player gone on small: the sheet waits for this one alone. */
    readonly client: MiniPlayerClient | null;
}

export interface CollectionSheets {
    readonly all: Signal<readonly CollectionSheet[]>;
    /** A title is about to open: its own sheet, if it waits aside. */
    opening(item: UnifiedCollectionItem): void;
    /** The title is about to close: aside if its player goes on small. */
    closing(): void;
    /** The page is back: true, its title with it, if « Agrandir » asked. */
    pageBack(): boolean;
}

/**
 * A title of a collection opens in place of its list, at the same address:
 * closing it leaves no route, so the route strategy that keeps a film's page
 * aside behind the mini-player never saw it, and the picture stopped with the
 * sheet. The page does the same for its own sheets here: alive, out of the
 * document, until « Agrandir » shows it again or the player is gone.
 *
 * Must run in an injection context.
 */
export function createCollectionSheets(options: {
    context: Signal<UnifiedCollectionDetailContext | null>;
    /** The collection's page, its sheets inside. */
    page: Element | undefined;
    show: (context: UnifiedCollectionDetailContext) => void;
}): CollectionSheets {
    const mini = inject(MiniPlayerService);
    const injector = inject(Injector);
    const waiting = signal<AsideSheet | null>(null);
    const shownKey = signal(0);
    let lastKey = 0;

    // The ✕, or another player in its place: nothing to come back to.
    effect(() => {
        const client = mini.client();
        const sheet = waiting();
        if (sheet && sheet.client !== client) {
            waiting.set(null);
        }
    });

    /** Its sheet again, and the player back in it once it is drawn. */
    const takeBack = (sheet: AsideSheet): void => {
        shownKey.set(sheet.key);
        waiting.set(null);
        afterNextRender(() => mini.settle(), { injector });
    };

    const enlarge = (): boolean => {
        const sheet = waiting();
        // The page itself was left: « Agrandir » goes to its address first.
        if (!sheet || !options.page?.isConnected) {
            return false;
        }
        takeBack(sheet);
        options.show(sheet.context);
        return true;
    };

    return {
        all: computed(() => {
            const aside = waiting();
            const context = options.context();
            return [
                ...(aside ? [aside] : []),
                ...(context
                    ? [{ key: shownKey(), aside: false, context }]
                    : []),
            ];
        }),
        opening: (item) => {
            // Another title over this one: the same sheet, as before.
            if (options.context()) {
                return;
            }
            const sheet = waiting();
            if (sheet?.context.item.uid === item.uid) {
                takeBack(sheet);
            } else {
                shownKey.set(++lastKey);
            }
        },
        closing: () => {
            const context = options.context();
            if (
                context &&
                options.page &&
                mini.leaveInPlace(options.page, enlarge)
            ) {
                waiting.set({
                    key: shownKey(),
                    aside: true,
                    context,
                    client: mini.client(),
                });
            }
        },
        pageBack: () => {
            if (mini.state() !== 'full') {
                return false;
            }
            enlarge();
            return true;
        },
    };
}

/**
 * A sheet aside leaves the document without being destroyed, as a page the
 * router keeps aside: the bar's ‹ and the sheet's image under the bar already
 * read `isConnected`, and are told to read it again.
 */
@Directive({ selector: '[appCollectionSheetAside]' })
export class CollectionSheetAsideDirective {
    readonly aside = input.required<boolean>({
        alias: 'appCollectionSheetAside',
    });

    constructor() {
        const sheet: HTMLElement = inject(ElementRef).nativeElement;
        const injector = inject(Injector);
        const place = sheet.ownerDocument.createComment('sheet aside');
        let away = false;

        effect(() => {
            const aside = this.aside();
            if (aside === away) {
                return;
            }
            away = aside;
            if (aside) {
                sheet.replaceWith(place);
            } else {
                place.replaceWith(sheet);
            }
            untracked(() => {
                injector.get(SheetUnderBarService).recheck();
                injector.get(WorkspaceBackNavigationService).recheck();
            });
        });
        inject(DestroyRef).onDestroy(() => place.remove());
    }
}
