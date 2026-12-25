import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    input,
    OnDestroy,
    OnInit,
    viewChild,
} from '@angular/core';
import { SubtitlePictureLayer } from '../web-video-support/subtitle-picture-layer';

/**
 * The subtitles of a Blu-ray or a DVD, which are pictures (idea 17), over the
 * `video` beside it. It takes no touch and says nothing to a screen reader:
 * the film's own words, drawn.
 */
@Component({
    selector: 'app-subtitle-picture',
    template: `<img #image alt="" aria-hidden="true" decoding="sync" hidden />`,
    styleUrl: './subtitle-picture.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubtitlePictureComponent implements OnInit, OnDestroy {
    readonly video = input.required<HTMLVideoElement>();
    private readonly image =
        viewChild.required<ElementRef<HTMLImageElement>>('image');
    private layer: SubtitlePictureLayer | null = null;

    ngOnInit(): void {
        this.layer = new SubtitlePictureLayer(
            this.video(),
            this.image().nativeElement
        );
        this.layer.attach();
    }

    ngOnDestroy(): void {
        this.layer?.destroy();
    }
}
