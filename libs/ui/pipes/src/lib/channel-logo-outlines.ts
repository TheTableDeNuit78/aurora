import { Injectable } from '@angular/core';

/** Logos drawn at the same time: a list shows a hundred at once. */
const AT_ONCE = 4;
/** About 5 KB each; past it, the oldest is drawn again if it comes back. */
const KEPT = 2_000;

/**
 * A channel's logo with a thin light line around it, so a dark one (France 3,
 * TV Breizh) reads on its dark square (DEFAUT-LOGOS-SOMBRES-CASE-NOIRE; Hugo,
 * 24 Dec 2026, C674 D, then C678 B: « dessiné une seule fois par logo »).
 *
 * The same line as `filter: drop-shadow(0 0 1px #fff)`, drawn once with the
 * logo into one small picture, at the exact size of its square. As a `filter`
 * it was drawn again at each step of the scroll, and Direct went from 200 to
 * 130 pictures a second; as a second picture behind the logo, from 151 to 141
 * (24 Dec 2026, 18:55 and 19:46).
 */
@Injectable({ providedIn: 'root' })
export class ChannelLogoOutlines {
    private readonly drawn = new Map<string, string | null>();
    private readonly asked = new Map<string, Promise<string | null>>();
    private readonly waiting: (() => void)[] = [];
    private running = 0;
    private readonly shown = new Set<() => void>();
    private scale: MediaQueryList | undefined;

    /** Already drawn: there from the first frame of a page that comes back. */
    known(address: string, side: number): string | null {
        return this.drawn.get(keyOf(address, side)) ?? null;
    }

    /** This logo and its line in a square of `side` CSS pixels, or none. */
    of(address: string, side: number): Promise<string | null> {
        const key = keyOf(address, side);
        const drawn = this.drawn.get(key);
        if (drawn !== undefined) return Promise.resolve(drawn);
        let asked = this.asked.get(key);
        if (!asked) {
            asked = this.inTurn(() => pictureOf(address, side)).then(
                (picture) => {
                    this.asked.delete(key);
                    this.keep(key, picture);
                    return picture;
                }
            );
            this.asked.set(key, asked);
        }
        return asked;
    }

    /**
     * Calls `again` when the window goes to a screen of another scale, where
     * a picture drawn for the first one would blur; returns the way to stop.
     */
    follow(again: () => void): () => void {
        this.shown.add(again);
        if (!this.scale) this.watchScale();
        return () => this.shown.delete(again);
    }

    /** The question names today's scale: a new one after each change. */
    private watchScale(): void {
        this.scale = globalThis.matchMedia?.(
            `(resolution: ${devicePixelRatio}dppx)`
        );
        this.scale?.addEventListener(
            'change',
            () => {
                this.watchScale();
                for (const again of this.shown) again();
            },
            { once: true }
        );
    }

    private keep(key: string, picture: string | null): void {
        this.drawn.set(key, picture);
        if (this.drawn.size > KEPT) {
            this.drawn.delete(this.drawn.keys().next().value as string);
        }
    }

    private async inTurn<T>(work: () => Promise<T>): Promise<T> {
        if (this.running >= AT_ONCE) {
            await new Promise<void>((resolve) => this.waiting.push(resolve));
        } else {
            this.running++;
        }
        try {
            return await work();
        } finally {
            const next = this.waiting.shift();
            if (next) next();
            else this.running--;
        }
    }
}

/** A screen at 125 % needs its own picture, as sharp as the logo. */
const keyOf = (address: string, side: number) =>
    `${Math.round(side * devicePixelRatio)} ${address}`;

async function pictureOf(
    address: string,
    side: number
): Promise<string | null> {
    // On the phone's page there is no PC to ask: the logo as it is.
    const bytes = await window.electron
        ?.channelLogoBytes?.(address)
        .catch(() => null);
    if (!bytes) return null;
    const source = URL.createObjectURL(new Blob([bytes as BlobPart]));
    try {
        const logo = new Image();
        logo.src = source;
        await logo.decode();
        return draw(logo, Math.round(side * devicePixelRatio));
    } catch {
        return null;
    } finally {
        URL.revokeObjectURL(source);
    }
}

/** At the place and size `object-fit: contain` gives the logo. */
function draw(logo: HTMLImageElement, side: number): string | null {
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    // Read back at once: never on the graphics card.
    const pen = canvas.getContext('2d', { willReadFrequently: true });
    if (!pen || !logo.naturalWidth || !logo.naturalHeight) return null;
    const scale = side / Math.max(logo.naturalWidth, logo.naturalHeight);
    const width = logo.naturalWidth * scale;
    const height = logo.naturalHeight * scale;
    pen.shadowColor = '#fff';
    // A canvas's blur is twice the radius of `drop-shadow`, in real pixels.
    pen.shadowBlur = 2 * devicePixelRatio;
    // As the browser reduces a picture on the page.
    pen.imageSmoothingQuality = 'medium';
    pen.drawImage(logo, (side - width) / 2, (side - height) / 2, width, height);
    return canvas.toDataURL();
}
