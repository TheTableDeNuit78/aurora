import { Location } from '@angular/common';
import { DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { parseWorkspaceShellRoute } from '@iptvnator/workspace/shell/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import {
    CATEGORY_SCOPE_CLEAR_NAVIGATION,
    SEARCH_INPUT_DEBOUNCE_MS,
} from './helpers/workspace-shell-constants';
import {
    getRoutePath,
    getRouteQueryParam,
    syncSearchQueryParam,
    urlWithSearchTerm,
} from './helpers/workspace-shell-route-utils';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

@Injectable()
export class WorkspaceShellSearchSyncService {
    private readonly router = inject(Router);
    private readonly location = inject(Location);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly stalkerStore = inject(StalkerStore);
    private readonly destroyRef = inject(DestroyRef);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly runtime = inject(RuntimeCapabilitiesService);

    private readonly searchDebounceTimeoutId = signal<ReturnType<
        typeof setTimeout
    > | null>(null);
    private lastSyncedUrl: string | null = null;
    /** The term the URL carries, or is being given by the effect below. */
    private urlTerm = '';

    readonly searchQuery = signal('');
    readonly appliedSearchQuery = signal('');

    constructor() {
        this.destroyRef.onDestroy(() => this.cancelPendingSearchApply());
        // Opening a settings search result navigates away from the typed
        // term; a keystroke still debouncing must not apply afterwards.
        this.destroyRef.onDestroy(
            inject(SettingsSearchService).onReveal(() =>
                this.cancelPendingSearchApply()
            )
        );

        this.router.events
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((event) => {
                if (event instanceof NavigationEnd) {
                    this.syncSearchFromUrl(event.urlAfterRedirects);
                } else if (
                    event instanceof NavigationStart &&
                    this.leavesEntryBehind(event)
                ) {
                    this.keepTypedTerm();
                }
            });

        this.syncSearchFromRoute();

        effect(() => {
            const context = this.routeState.currentContext();
            const section = this.routeState.currentSection();
            const term = this.appliedSearchQuery();

            if (!context || context.provider !== 'xtreams') {
                return;
            }

            if (section === 'search') {
                this.xtreamStore.setSearchTerm(term);
                return;
            }

            if (
                section === 'vod' ||
                section === 'series' ||
                section === 'live'
            ) {
                this.xtreamStore.setCategorySearchTerm(term);
            }
        });

        effect(() => {
            const context = this.routeState.currentContext();
            const section = this.routeState.currentSection();
            const term = this.appliedSearchQuery();

            if (
                context?.provider !== 'stalker' ||
                !section ||
                (section !== 'vod' && section !== 'series' && section !== 'itv')
            ) {
                return;
            }

            this.stalkerStore.setSearchPhrase(term);
        });

        effect(() => {
            if (!this.routeState.currentRoute().usesQuerySearch) {
                return;
            }

            const term = this.appliedSearchQuery();
            const url = this.routeState.currentUrl();
            const navigation = this.router.currentNavigation();
            // Wait for typing and navigation to settle: a q write must not
            // supersede scope clearing or recursively restart its own echo.
            if (this.searchDebounceTimeoutId() !== null || navigation) {
                return;
            }
            this.urlTerm = term;
            const entryTerm = getRouteQueryParam(
                this.router,
                this.location.path(),
                'q'
            );
            syncSearchQueryParam(this.router, url, term, entryTerm === term);
        });
    }

    /**
     * Each letter typed. Films, Séries and Direct of an Xtream account search
     * a list already in memory (3R-FILTRE-LISTE-ATTEND-FIN-DE-FRAPPE-F4), and
     * its Recherche, on the PC, the app's own database
     * (5-RECHERCHE-FILTRES-F3): they follow every letter at once, and only
     * the URL waits for the typing to pause. Direct's page, Favourites,
     * History, Downloads and Accounts read what is typed
     * (`injectListSearchTerm`); the other screens ask a server or read the
     * URL.
     */
    onSearchInput(value: string): void {
        this.searchQuery.set(value);
        this.scheduleSearchApply(value);
        if (this.followsEachLetter()) {
            this.appliedSearchQuery.set(value.trim());
        }
    }

    /**
     * What was typed, written into the list's own entry the moment it is left
     * for another: a list follows each letter, its address only the pause
     * after the last one, so a title opened in between left an entry without
     * the term, and Back gave the list unfiltered
     * (5-FAVORIS-HISTORIQUE-CHAQUE-LETTRE-F6). In place, not by a navigation:
     * one would land on the entry that comes next. Not Settings, whose term
     * is left out on purpose (`onSearchEnter`).
     */
    keepTypedTerm(): void {
        const { usesQuerySearch, kind } = this.routeState.currentRoute();
        if (!usesQuerySearch || kind === 'settings') {
            return;
        }
        const url = urlWithSearchTerm(
            this.router,
            this.routeState.currentUrl(),
            this.searchQuery()
        );
        if (url !== null) {
            this.location.replaceState(url, '', window.history.state);
        }
    }

    /** A page opened by the app, whose way back is the entry on screen. */
    private leavesEntryBehind(event: NavigationStart): boolean {
        return (
            event.navigationTrigger === 'imperative' &&
            !this.router.currentNavigation()?.extras.replaceUrl &&
            getRoutePath(event.url) !==
                getRoutePath(this.routeState.currentUrl())
        );
    }

    private followsEachLetter(): boolean {
        if (this.routeState.currentContext()?.provider !== 'xtreams') {
            return false;
        }
        const section = this.routeState.currentSection();
        return (
            section === 'vod' ||
            section === 'series' ||
            section === 'live' ||
            (section === 'search' &&
                this.runtime.supportsXtreamSqliteDataSource)
        );
    }

    syncSearchFromRoute(): void {
        this.syncSearchFromUrl(this.routeState.currentUrl());
    }

    /**
     * Adopts a term from outside the input box (URL `q`) into
     * both signals. The trim keeps the applied-terms-are-always-trimmed
     * invariant structural for URL-sourced values too: an externally crafted
     * `?q=Bein%20` must not put an untrimmed term into `appliedSearchQuery`,
     * or the URL-sync effect's trimmed rewrite would fail the echo guard's
     * equality check and snap the box — the same eaten-keystroke cycle the
     * guard exists to prevent — while the portal stores dispatch twice.
     */
    setSearchState(value: string): void {
        this.cancelPendingSearchApply();
        const trimmed = value.trim();
        this.searchQuery.set(trimmed);
        this.appliedSearchQuery.set(trimmed);
    }

    /**
     * Applies a term now, always in its trimmed form: the URL sync and the
     * portal stores only ever act on the trimmed term, and an untrimmed
     * applied term would make the router echo of our own `q` look like
     * foreign search intent. The box (`searchQuery`) keeps what was actually
     * typed, trailing whitespace included. This supersedes a queued debounce
     * — pressing Enter commits the term, and the keystroke that is still
     * waiting must not reapply the older one behind it.
     */
    applySearchQuery(value: string): void {
        this.cancelPendingSearchApply();
        this.appliedSearchQuery.set(value.trim());
    }

    private syncSearchFromUrl(url: string): void {
        const previousUrl = this.lastSyncedUrl;
        this.lastSyncedUrl = url;

        const nextTerm = parseWorkspaceShellRoute(url).usesQuerySearch
            ? getRouteQueryParam(this.router, url, 'q')
            : '';

        // An app-initiated navigation that stays on the same page and carries
        // the term we already applied brings no search intent of its own: it is
        // either an unrelated query param the page wrote (a filter chip, a
        // refresh bump) or the router echoing back our own `q`. Syncing anyway
        // would cancel the pending debounce and reset the box to the applied
        // term, silently eating everything typed since — the whole word when
        // the first keystroke has not been applied yet, or just-typed trailing
        // whitespace once the debounce has fired ("Bein " snaps to "Bein" and
        // typing on yields "BeinSports"). Applied terms are always trimmed, so
        // the echoed `q` compares directly.
        //
        // The trigger check keeps that narrow: history is always authoritative,
        // so back/forward re-applies what the entry carries even mid-typing.
        // `lastSuccessfulNavigation` is set immediately before `NavigationEnd`
        // is emitted, so it describes the navigation being handled here.
        //
        // The comparison trims `nextTerm` because adoption would too: a URL
        // still carrying a not-yet-rewritten untrimmed `q` adopts to exactly
        // the applied state, so syncing could only cancel a pending debounce.
        //
        // A list that follows each letter is ahead of the URL while the
        // typing goes on: `am` written in the URL lands when `ame` is
        // already applied. The term the URL was given, or still has, is no
        // search intent either.
        const navigation = this.router.lastSuccessfulNavigation();
        // Scope clearing carries the raw input's normalized term, even before
        // its debounce applies. The transient intent never survives history.
        const clearingScope =
            navigation?.extras.info === CATEGORY_SCOPE_CLEAR_NAVIGATION;
        const urlTerm = nextTerm.trim();
        const samePageEcho =
            previousUrl !== null &&
            getRoutePath(url) === getRoutePath(previousUrl) &&
            (urlTerm === this.appliedSearchQuery() || urlTerm === this.urlTerm);
        this.urlTerm = urlTerm;
        if (
            navigation?.trigger === 'imperative' &&
            (clearingScope || samePageEcho)
        ) {
            return;
        }

        this.setSearchState(nextTerm);
    }

    private scheduleSearchApply(value: string): void {
        this.cancelPendingSearchApply();
        this.searchDebounceTimeoutId.set(
            setTimeout(() => {
                this.searchDebounceTimeoutId.set(null);
                this.applySearchQuery(value);
            }, SEARCH_INPUT_DEBOUNCE_MS)
        );
    }

    private cancelPendingSearchApply(): void {
        const timeoutId = this.searchDebounceTimeoutId();
        if (timeoutId !== null) {
            clearTimeout(timeoutId);
            this.searchDebounceTimeoutId.set(null);
        }
    }
}
