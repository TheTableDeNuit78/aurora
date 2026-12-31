import { DOCUMENT } from '@angular/common';
import { DestroyRef, ElementRef, inject } from '@angular/core';

/** Between two reads of what the PC has, while the page is in front. */
const READ_EVERY_MS = 15_000;

/** What the phone's Home shows of its PC, and how it is read. */
export interface PcReading {
    /** Reads it again; false when the PC did not answer. Never throws. */
    readonly read: () => Promise<boolean>;
    /** `onSourceVerified`: told each time the page has checked its PC. */
    readonly onChecked: (listener: () => void) => () => void;
    /** `onChecked` tells each change too: heard, it is not read again alone. */
    readonly told?: boolean;
}

/**
 * On the phone's Home, what its PC has: read as the page opens, as soon as the
 * PC is checked, then every 15 s and on its return while it is in front; no
 * more once it is left. Told of each change, it asks nothing every 15 s but
 * what it could not hear. Called where the page's own parts are injected.
 */
export function keepReadFromPc({ read, onChecked, told }: PcReading): void {
    const page = inject(DOCUMENT);
    const host: HTMLElement = inject(ElementRef).nativeElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let heard = false;
    let over = false;
    const readNow = async () => {
        clearTimeout(timer);
        heard = await read();
        if (over) return;
        clearTimeout(timer);
        if (!(told && heard)) timer = setTimeout(next, READ_EVERY_MS);
    };
    const next = () => {
        // Hidden, nothing is read: its return reads at once. Kept aside
        // under another page, it waits.
        if (page.visibilityState === 'hidden') return;
        if (host.isConnected) void readNow();
        else timer = setTimeout(next, READ_EVERY_MS);
    };
    const back = () => {
        if (page.visibilityState !== 'visible') return;
        clearTimeout(timer);
        next();
    };
    page.addEventListener('visibilitychange', back);
    // The Home may open before the PC's server is checked: read as soon as
    // it is, so what it has comes with the page and never pushes it later.
    const stopChecked = onChecked(() => {
        if (told || !heard) back();
    });
    inject(DestroyRef).onDestroy(() => {
        over = true;
        clearTimeout(timer);
        stopChecked();
        page.removeEventListener('visibilitychange', back);
    });
    void readNow();
}
