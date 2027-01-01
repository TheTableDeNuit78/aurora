import {
    Component,
    ElementRef,
    inject,
    input,
    OnInit,
    output,
} from '@angular/core';

/** The player inside the fiches’ player, without its engine. */
@Component({
    selector: 'app-web-player-view',
    template: '',
})
export class StubWebPlayerViewComponent implements OnInit {
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    readonly playbackSessionKey = input<unknown>();
    readonly streamUrl = input<unknown>();
    readonly title = input<unknown>();
    readonly mediaTitle = input<unknown>();
    readonly upNext = input<unknown>();
    readonly playback = input<unknown>();
    readonly volume = input<unknown>();
    readonly startTime = input<unknown>();
    readonly seriesNavigation = input<unknown>();
    readonly alternativeSources = input<unknown>();
    readonly providerSilent = input(false);
    readonly anotherVersion = input<(() => boolean) | null>(null);
    readonly alternativeSourceRequested = output<string>();
    readonly sourceCheckRequested = output<string>();
    readonly playbackFailed = output<unknown>();
    readonly hearTime = input<unknown>(null);
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();

    /** The box it is born in, before anything plays (4.19). */
    ngOnInit(): void {
        const { nativeElement } = this.host;
        nativeElement.dataset['bornInPhoneBox'] = String(
            nativeElement.closest('.player-shell--phone') !== null
        );
    }
}
