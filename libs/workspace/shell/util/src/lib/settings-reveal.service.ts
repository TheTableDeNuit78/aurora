import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';

/** Pending "scroll to and highlight this row" request for the settings page. */
export interface SettingsRevealRequest {
    readonly id: string;
    readonly section: string;
    readonly fallbackId?: string;
    /** Distinguishes repeated requests for the same row. */
    readonly nonce: number;
}

/** What opening a row asks of it. */
export type SettingsRevealTarget = Omit<SettingsRevealRequest, 'nonce'>;

/**
 * Opens a settings row: its section page, then the page scrolls to it and
 * highlights it. Apart from `SettingsSearchService`, whose list of every row
 * and its words comes with the settings page alone: the shell, loaded with
 * the Home page, needs only this.
 */
@Injectable({ providedIn: 'root' })
export class SettingsRevealService {
    private readonly router = inject(Router);
    private readonly request = signal<SettingsRevealRequest | null>(null);
    private readonly listeners = new Set<() => void>();
    private nonce = 0;
    private best?: (query: string) => SettingsRevealTarget | undefined;

    /** Row the settings page should scroll to and highlight next. */
    readonly pending = this.request.asReadonly();

    /**
     * Runs `listener` synchronously before every reveal navigation, so the
     * shell can drop a search keystroke still waiting for its debounce: if
     * it applied later, its `q` navigation would supersede the reveal.
     */
    onReveal(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** Opens the row's section page and asks it to highlight the row. */
    reveal({ id, section, fallbackId }: SettingsRevealTarget): void {
        this.listeners.forEach((listener) => listener());
        this.nonce += 1;
        this.request.set({ id, section, fallbackId, nonce: this.nonce });
        void this.router.navigate(['/workspace/settings', section]);
    }

    /** Called by the settings page once it has handled `request`. */
    complete(request: SettingsRevealRequest): void {
        if (this.request()?.nonce === request.nonce) {
            this.request.set(null);
        }
    }

    /** The settings page's search, brought by the page itself. */
    searchWith(
        best: (query: string) => SettingsRevealTarget | undefined
    ): void {
        this.best = best;
    }

    /** Opens the row that answers `query` best; false when none does. */
    revealBest(query: string): boolean {
        const target = this.best?.(query);
        if (target) {
            this.reveal(target);
        }
        return !!target;
    }
}
