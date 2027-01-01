import {
    effect,
    inject,
    Injectable,
    linkedSignal,
    signal,
    type Signal,
    untracked,
    type WritableSignal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';

/**
 * Render window for the account's search, which receives its complete result
 * set in one response. The window grows via the layout's `nearEnd` scroll
 * hook.
 */
export const IN_PORTAL_RESULTS_CHUNK = 60;

/**
 * What a phone held upright draws first: six rows of three, more than its
 * screen shows.
 */
export const FIRST_DRAWN_ON_PHONE = 18;

/**
 * An answer left alone this long: no letter follows, the rest is drawn, and
 * the pictures are asked for.
 */
const REST_AFTER_MS = 300;

/** The account's titles, in their order: never the other groups' cards. */
const DRAWN_TITLES = '[data-search-titles] > *';

/** By question: the titles it takes down to where its page was left. */
@Injectable({ providedIn: 'root' })
class SearchDrawnMemory {
    readonly down = new Map<string, number>();
}

/**
 * How many of the account's titles are drawn: `first` of them for each
 * question asked, the whole first chunk soon after, more as the end comes
 * near. The same question answered again (Back, the catalog refreshed) keeps
 * them.
 *
 * DEFAUT-RECHERCHE-PLACE: a Back draws at once the titles down to where the
 * page was left, so the shell's memory (`WorkspaceScrollMemoryService`) finds
 * its place in the first image. Chunk by chunk, the page went down in jumps,
 * and « À la télé », under the titles, passed for the place. Never more than
 * it takes: 600 titles gone through, then the page left at its top, open
 * again on the first 60.
 *
 * Built in the page's injection context; `page` holds the results and ends
 * where they stop showing; `lacks`: the answer is there, with more titles than
 * those drawn; `typing`: another letter may come.
 */
export function injectDrawnResults(
    question: () => string,
    page: () => HTMLElement | undefined,
    first: () => number,
    lacks: (drawn: number) => boolean,
    typing: () => boolean
): WritableSignal<number> {
    const { down } = inject(SearchDrawnMemory);
    const router = inject(Router);
    let back = router.currentNavigation?.()?.trigger === 'popstate';
    const drawn = linkedSignal({
        source: question,
        computation: (asked) => (back && down.get(asked)) || untracked(first),
    });

    // As many again, a task each: a touch goes in between. Never under the
    // letters; the answer's own rest runs meanwhile.
    let answered: string | undefined;
    let since = 0;
    effect((onCleanup) => {
        const asked = question();
        const count = drawn();
        if (count >= IN_PORTAL_RESULTS_CHUNK) return;
        if (!lacks(count)) {
            answered = undefined;
            return;
        }
        if (asked !== answered) {
            answered = asked;
            since = performance.now();
        }
        if (typing()) return;
        const step = untracked(first);
        const rest = since + REST_AFTER_MS - performance.now();
        const timer = setTimeout(
            () => drawn.set(Math.min(count + step, IN_PORTAL_RESULTS_CHUNK)),
            count > step ? 0 : Math.max(0, rest)
        );
        onCleanup(() => clearTimeout(timer));
    });

    /** Called while the page is still there. */
    const note = () => {
        const asked = question();
        const count = drawn();
        const element = page();
        if (!element || count <= IN_PORTAL_RESULTS_CHUNK) {
            down.set(asked, Math.min(count, IN_PORTAL_RESULTS_CHUNK));
            return;
        }
        const bottom = element.getBoundingClientRect().bottom;
        const under = Array.from(
            element.querySelectorAll(DRAWN_TITLES)
        ).findIndex((title) => title.getBoundingClientRect().top >= bottom);
        const chunks = (under < 0 ? count : under) / IN_PORTAL_RESULTS_CHUNK;
        down.set(asked, Math.ceil(chunks) * IN_PORTAL_RESULTS_CHUNK);
    };
    router.events?.pipe(takeUntilDestroyed()).subscribe((event) => {
        if (!(event instanceof NavigationStart)) return;
        untracked(note);
        back = event.navigationTrigger === 'popstate';
    });
    return drawn;
}

/**
 * 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: a name is being typed (`follows`: off the
 * PC), and another letter may come. Nothing is asked of the network meanwhile.
 * Never a word pasted or touched: it is whole.
 */
export function injectTypedByLetter(
    term: () => string,
    follows: () => boolean
): Signal<boolean> {
    const held = signal(false);
    let last: string | undefined;
    effect((onCleanup) => {
        // « jason », then its space, then « jason s »: the space is typed too,
        // and adds no letter to the one after it.
        const letters = term().replace(/\s+/g, '');
        const typed =
            last !== undefined &&
            (letters === last || Math.abs(letters.length - last.length) === 1);
        last = letters;
        const holds = typed && untracked(follows);
        held.set(holds);
        if (!holds) return;
        const timer = setTimeout(() => held.set(false), REST_AFTER_MS);
        onCleanup(() => clearTimeout(timer));
    });
    return held.asReadonly();
}

/**
 * 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: the titles whose picture may be asked for.
 * Searched at each letter, a name asked for five times the posters it did after
 * the typing's pause: the next letter put them away, the right ones came behind
 * them, and the phone's data paid for all. While it is typed letter by letter,
 * then searched, none is added. The first answer of a page has none either
 * under the letters; a Back, searched again, has its own at once.
 */
export function injectPicturedTitles(
    typing: () => boolean,
    searching: () => boolean,
    titles: () => readonly { readonly id: number }[]
): Signal<ReadonlySet<number>> {
    return linkedSignal<
        {
            typing: boolean;
            searching: boolean;
            titles: readonly { readonly id: number }[];
        },
        ReadonlySet<number>
    >({
        source: () => ({
            typing: typing(),
            searching: searching(),
            titles: titles(),
        }),
        computation: (now, before) => {
            if (before && (now.typing || now.searching)) return before.value;
            return new Set(now.typing ? [] : now.titles.map(({ id }) => id));
        },
    });
}

/**
 * 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: what an answer costs this device, from its
 * titles to the image that shows the `first` of them. An effect of the page
 * runs before its template: their cards are built in between. Never the titles
 * that come after, nor a shorter answer: they cost less than a letter typed.
 */
export function onFirstDrawn(
    titles: () => readonly unknown[],
    first: () => number,
    tell: (ms: number) => void
): void {
    effect(() => {
        const began = performance.now();
        if (titles().length !== untracked(first)) return;
        requestAnimationFrame(() =>
            setTimeout(() => tell(performance.now() - began))
        );
    });
}
