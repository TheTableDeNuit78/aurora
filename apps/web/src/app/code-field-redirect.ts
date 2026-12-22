import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';

/** Settings → Server, where the phone types the PC's code. */
export const CODE_FIELD_URL = '/workspace/settings/server';

export function onCodeField(url: string): boolean {
    return url.split(/[?#]/)[0].replace(/\/+$/, '').endsWith(CODE_FIELD_URL);
}

/**
 * 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:57: « quand je mets l'adresse IP, il
 * me met direct sur la page à jetons, et là je rentre le jeton ») — a phone
 * whose server refuses it at the page's first answer goes straight to the
 * code field: once per page load, never when it is there already, never
 * later (a refusal in the middle of a film keeps the banner's link). The
 * code taken, it goes back to the page it was sent from.
 */
@Injectable({ providedIn: 'root' })
export class CodeFieldRedirect {
    private readonly router = inject(Router);
    private readonly document = inject(DOCUMENT);
    private settledOnce = false;
    private from: string | null = null;

    /**
     * The server's first answer of this page load; `refused` when it asks
     * a phone for a code. True when the page goes to the code field.
     */
    settled(refused: boolean): boolean {
        if (this.settledOnce) return false;
        this.settledOnce = true;
        const here = this.here();
        if (
            !refused ||
            onCodeField(here) ||
            onCodeField(this.document.location?.pathname ?? '')
        )
            return false;
        this.from = here;
        void this.router.navigateByUrl(CODE_FIELD_URL).catch(() => {
            this.from = null;
        });
        return true;
    }

    /**
     * Where the phone is. Before the router's first navigation ends (a page
     * just reloaded, its server already answering) `router.url` is still
     * « / », which leads home: the address bar says the page instead. Its
     * hash (`#c=`, the code) is left out.
     */
    private here(): string {
        const location = this.document.location;
        if (this.router.navigated || !location) return this.router.url;
        return `${location.pathname}${location.search}`;
    }

    /** The code taken: back to the page the phone was sent from, if any. */
    returnAfterCode(): void {
        const from = this.from;
        this.from = null;
        if (from && !onCodeField(from))
            void this.router.navigateByUrl(from).catch(() => undefined);
    }
}
