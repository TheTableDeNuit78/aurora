import {
    DestroyRef,
    Directive,
    ElementRef,
    inject,
    input,
    type OnInit,
} from '@angular/core';
import { ChannelLogoOutlines } from './channel-logo-outlines';
import { LogoLoadedDirective } from './logo-loaded.directive';

/**
 * Shows a channel's logo with its light line (`channel-logo-outlines.ts`) in
 * place of the logo alone, as the `content` of the same `<img>`: its address,
 * its `load` and its size stay the logo's, and the page has no element, no
 * layer and no picture more to paint. A native listener, outside Angular, as
 * `LogoLoadedDirective`.
 *
 * Only a logo that has loaded gets one, so a list's lazy logos ask for theirs
 * as they come near the screen; one already drawn is there at once.
 */
@Directive({
    selector: 'img[appChannelLogoOutline]',
})
export class ChannelLogoOutlineDirective implements OnInit {
    /** The side of the logo's square, in CSS pixels. */
    readonly side = input.required<number>({ alias: 'appChannelLogoOutline' });

    private readonly image =
        inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;
    private readonly outlines = inject(ChannelLogoOutlines);
    private gone = false;

    constructor() {
        const { image } = this;
        const loaded = () => this.outline();
        image.addEventListener('load', loaded);
        const unfollow = this.outlines.follow(() => {
            if (this.isThere()) this.outline();
        });
        inject(DestroyRef).onDestroy(() => {
            this.gone = true;
            unfollow();
            image.removeEventListener('load', loaded);
        });
    }

    /** After the address is bound. */
    ngOnInit(): void {
        const known = this.outlines.known(this.image.src, this.side());
        if (known) this.show(known);
        else if (this.isThere()) this.outline();
    }

    /** A broken picture is complete too, 0 wide. */
    private isThere(): boolean {
        return this.image.complete && this.image.naturalWidth > 0;
    }

    private outline(): void {
        const address = this.image.src;
        const known = this.outlines.known(address, this.side());
        // Until its own is drawn, the logo alone: never the one before it.
        this.show(known);
        if (known) return;
        void this.outlines.of(address, this.side()).then((picture) => {
            // The row may have gone, or taken another channel meanwhile.
            if (!this.gone && this.image.src === address) this.show(picture);
        });
    }

    private show(picture: string | null): void {
        this.image.style.content = picture ? `url("${picture}")` : '';
    }
}

/** A channel’s logo: over its letters once it has loaded, with its light line. */
export const CHANNEL_LOGO = [
    LogoLoadedDirective,
    ChannelLogoOutlineDirective,
] as const;
