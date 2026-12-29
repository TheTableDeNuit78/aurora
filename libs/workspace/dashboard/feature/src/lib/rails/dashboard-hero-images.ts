import { signal } from '@angular/core';
import type { DashboardHeroImageDecoder } from './dashboard-hero-image-decoder';

const marked = (state: Record<string, true>, url: string) =>
    state[url] ? state : { ...state, [url]: true as const };

/** What became of a showcase's images, by address. */
export class DashboardHeroImages {
    readonly failed = signal<Record<string, true>>({});
    /** Patched-in images, loaded and decoded: a slide may switch to them. */
    readonly ready = signal<Record<string, true>>({});
    /** Decodes on their way: each image decodes once, however often asked. */
    private readonly decoding = new Set<string>();

    /** `drawn`: the images with nothing left to decode (their still). */
    constructor(
        private readonly decode: DashboardHeroImageDecoder,
        drawn: Iterable<string> = []
    ) {
        for (const url of drawn) {
            this.ready.update((state) => marked(state, url));
        }
    }

    markFailed(url: string): void {
        this.failed.update((state) => marked(state, url));
    }

    prepare(url: string): void {
        if (this.ready()[url] || this.failed()[url] || this.decoding.has(url)) {
            return;
        }
        this.decoding.add(url);
        this.decode(url).then(
            () => this.ready.update((state) => marked(state, url)),
            () => this.markFailed(url)
        );
    }
}
