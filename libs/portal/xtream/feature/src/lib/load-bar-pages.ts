import type { Injector } from '@angular/core';
import type { Route, Routes } from '@angular/router';
import {
    oncePhoneRests,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { firstValueFrom, isObservable } from 'rxjs';
import { NewTitlesKept } from './new-titles/new-titles-kept';
import {
    XTREAM_PAGE_LOADERS,
    XTREAM_SHEET_LOADERS,
} from './xtream-feature.routes';

type ComponentLoader = Route['loadComponent'];
type IdleScheduler = (run: () => void, options: { timeout: number }) => number;

/**
 * The bar's pages outside the account's space. Their code is the app's own,
 * out of a library's reach: the route of each loads it.
 */
const OTHER_PAGES = [
    'workspace/settings/:section',
    'workspace/downloads',
    'workspace/global-favorites',
    'workspace/sources',
];

function loaderAt(config: Routes, address: string): ComponentLoader {
    let level: Routes | undefined = config;
    let route: Route | undefined;
    for (const path of address.split('/')) {
        route = level?.find((candidate) => candidate.path === path);
        level = route?.children;
    }
    return route?.loadComponent;
}

/** Films' and Series' grid first: the pages opened most. */
export function barPageLoaders(config: Routes): readonly ComponentLoader[] {
    return [
        ...XTREAM_PAGE_LOADERS,
        ...XTREAM_SHEET_LOADERS,
        ...OTHER_PAGES.map((address) => loaderAt(config, address)),
    ];
}

function nextIdle(): Promise<void> {
    const idle = (globalThis as { requestIdleCallback?: IdleScheduler })
        .requestIdleCallback;
    return new Promise((resolve) => {
        if (idle) {
            idle(resolve, { timeout: 5000 });
        } else {
            setTimeout(resolve, 0);
        }
    });
}

/** The same, on a phone neither hot nor short of battery (4.76). */
async function nextRest(): Promise<void> {
    await new Promise<void>(oncePhoneRests);
    await nextIdle();
}

/**
 * 5-PAGES-CODE-AU-REPOS-F3 (23 Dec 2026): the first click on Films, on the
 * Settings or on the Downloads read the page's code from the disk (104, 436
 * and 231 kB) before it could show it. The workspace loads them all once its
 * first page has rendered: one per idle moment, so a click in between waits
 * for one of them at most. Only their code, by the loaders their routes hold:
 * the router's own preloading would open the account's session with them. A
 * load that fails is retried by the click.
 */
export async function loadBarPages(
    loaders: readonly ComponentLoader[],
    idle: () => Promise<void> = nextRest
): Promise<void> {
    for (const load of loaders) {
        await idle();
        try {
            // A route loader may also answer with an Observable.
            const loading = load?.();
            await (isObservable(loading) ? firstValueFrom(loading) : loading);
        } catch {
            // The click asks again.
        }
    }
}

/**
 * Then the grid of Films, Series and Direct, drawn once at rest
 * (`grid-rehearsal.ts`). Never on the TV, whose rows are its own.
 */
export async function drawGridAhead(injector: Injector): Promise<void> {
    if (document.documentElement.classList.contains('tv-shell')) return;
    // Before its steps, never between them: at a click, it takes its made-up
    // page away at the next one.
    await new Promise<void>(oncePhoneRests);
    try {
        const { rehearseGrid } = await import('./grid-rehearsal');
        await rehearseGrid(injector, nextIdle);
    } catch {
        // The click draws it as before.
    }
}

/** Then the player, once too (`player-rehearsal.ts`); never on the TV. */
export async function drawPlayerAhead(
    injector: Injector,
    idle: () => Promise<void> = nextIdle
): Promise<void> {
    if (document.documentElement.classList.contains('tv-shell')) return;
    // As the grid: before its steps, never between them.
    await new Promise<void>(oncePhoneRests);
    try {
        const { rehearsePlayer } = await import('./player-rehearsal');
        await rehearsePlayer(injector, idle);
    } catch {
        // The click draws it as before.
    }
}

/**
 * Then « Catégories à afficher », once too (`category-dialog-rehearsal.ts`):
 * on a phone only. The PC's opens on the list its page knows, and never on the
 * TV, as the others.
 */
export async function drawCategoriesAhead(
    injector: Injector,
    idle: () => Promise<void> = nextIdle
): Promise<void> {
    if (
        document.documentElement.classList.contains('tv-shell') ||
        injector.get(RuntimeCapabilitiesService).supportsXtreamSqliteDataSource
    )
        return;
    // As the grid: before its steps, never between them.
    await new Promise<void>(oncePhoneRests);
    try {
        const { rehearseCategoryDialog } =
            await import('./category-management-dialog/category-dialog-rehearsal');
        await rehearseCategoryDialog(injector, idle);
    } catch {
        // The click draws it as before.
    }
}

/** « Nouveautés » opens on titles read ahead, the pages' code once there. */
export function keepNewTitlesReady(injector: Injector): void {
    injector.get(NewTitlesKept).follow(nextRest);
}
