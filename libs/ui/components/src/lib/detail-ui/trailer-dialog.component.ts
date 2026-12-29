import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    inject,
    viewChild,
} from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { DialogShellComponent } from '../dialog-shell/dialog-shell.component';
import { DialogFooterDirective } from '../dialog-shell/dialog-shell.directives';
import { TrailerFrameAhead } from './trailer-frame-ahead';
import {
    answeringEmbedUrl,
    onTrailerRefused,
    youtubeSearchUrl,
    youtubeWatchUrl,
} from './trailer-refusal';

export interface TrailerDialogData {
    /** A `youtube-nocookie.com/embed/...` URL, see `youtubeEmbedUrl`. */
    readonly embedUrl: string;
    readonly title: string;
}

/**
 * The trailer, as a 16:9 YouTube embed in a modal over the details column,
 * in the dialog shell: the heading names it, the frame fills the body and
 * the footer keeps a Close beside the header's. In the phone app, a trailer
 * YouTube refuses to a page closes the modal: the app opens it on YouTube, or
 * the title's other trailers when YouTube does not play it either. A player
 * made ready while the pointer rested on the button (`TrailerFrameAhead`)
 * takes the frame's place.
 */
@Component({
    selector: 'app-trailer-dialog',
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatDialogModule,
        MatButtonModule,
        TranslatePipe,
    ],
    template: `
        <app-dialog-shell
            [heading]="
                'PORTALS.DETAIL.TRAILER_OF' | translate: { title: data.title }
            "
        >
            <div #place class="trailer__frame">
                @if (!ahead) {
                    <iframe
                        #frame
                        class="trailer__iframe"
                        [src]="embedUrl"
                        [title]="data.title"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                        referrerpolicy="strict-origin-when-cross-origin"
                        allowfullscreen
                    ></iframe>
                }
            </div>
            <div appDialogFooter>
                <button
                    mat-button
                    type="button"
                    mat-dialog-close
                    data-test-id="trailer-dialog-close"
                >
                    {{ 'CLOSE' | translate }}
                </button>
            </div>
        </app-dialog-shell>
    `,
    styles: `
        :host {
            display: block;
        }

        // The 16:9 frame fills the body edge to edge: it cancels the
        // body's padding (the shell's bleeds: 16px in Aurora, with none
        // over the footer; 20px in the other themes).
        .trailer__frame {
            position: relative;
            margin: var(--app-dialog-bleed) var(--app-dialog-bleed)
                var(--app-dialog-bleed-bottom);
            aspect-ratio: 16 / 9;
            background: #000;
        }

        .trailer__iframe {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            border: 0;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrailerDialogComponent {
    readonly data = inject<TrailerDialogData>(MAT_DIALOG_DATA);
    private readonly app = phoneApp();
    readonly embedUrl: SafeResourceUrl = inject(
        DomSanitizer
    ).bypassSecurityTrustResourceUrl(
        withAutoplay(
            this.app
                ? answeringEmbedUrl(this.data.embedUrl, window.location.origin)
                : this.data.embedUrl
        )
    );
    protected readonly ahead = inject(TrailerFrameAhead).take(
        this.data.embedUrl
    );
    private readonly place =
        viewChild.required<ElementRef<HTMLElement>>('place');
    private readonly frame =
        viewChild.required<ElementRef<HTMLIFrameElement>>('frame');

    constructor() {
        const destroyRef = inject(DestroyRef);
        const ahead = this.ahead;
        if (ahead) {
            afterNextRender(() =>
                destroyRef.onDestroy(ahead.placeIn(this.place().nativeElement))
            );
            return;
        }
        const app = this.app;
        if (!app) {
            return;
        }
        const dialog = inject(MatDialogRef);
        const translate = inject(TranslateService);
        afterNextRender(() => {
            const { embedUrl, title } = this.data;
            const stop = onTrailerRefused(
                this.frame().nativeElement,
                embedUrl,
                () => {
                    dialog.close();
                    app.tell(
                        'openTrailer',
                        youtubeWatchUrl(embedUrl),
                        youtubeSearchUrl(
                            translate.instant('PORTALS.DETAIL.TRAILER_OF', {
                                title,
                            })
                        )
                    );
                }
            );
            destroyRef.onDestroy(stop);
        });
    }
}

function withAutoplay(embedUrl: string): string {
    try {
        const url = new URL(embedUrl);
        url.searchParams.set('autoplay', '1');
        return url.toString();
    } catch {
        return embedUrl;
    }
}
