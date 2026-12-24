import { type Signal, computed } from '@angular/core';
import type { TranslateService } from '@ngx-translate/core';
import { hasPictureBars } from './picture-bars';
import { choosePictureFormat } from './picture-enlarged';
import { nextPictureFormat, pictureFormatLabelKey } from './picture-format';
import type {
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
} from './player-controls.model';

/** Said when the film has no bar to cut: nothing changes on the screen. */
const NO_BARS = 'EMBEDDED_MPV.PLAYER.ASPECT_NO_BARS';

export interface ControlsPictureFormatDeps {
    readonly state: Signal<PlayerControlsState>;
    readonly capabilities: Signal<PlayerControlsCapabilities>;
    /** The controls' host: it fills the player, so its shape is the screen's. */
    readonly host: HTMLElement;
    readonly translate: (key: string) => string;
    /** Through the memory per title: the format comes back with the title. */
    readonly commands: () => PlayerControlsCommands;
    readonly flash: (icon: string, label: string) => void;
    readonly reveal: () => void;
}

/** What the player controls give their picture button. */
export interface PictureFormatControls {
    readonly state: Signal<PlayerControlsState>;
    readonly capabilities: Signal<PlayerControlsCapabilities>;
    readonly titleMemory: {
        controller(): { readonly commands: PlayerControlsCommands };
    };
    readonly feedback: { flash(icon: string, label: string): void };
    reveal(): void;
}

/**
 * The picture button of the dock and its key, Z (3R-FORMAT-IMAGE-LECTEUR-F1;
 * Hugo, 22 Dec 2026 at 09:27: « Il faudrait mettre un bouton directement sur
 * le lecteur […] quand j'appuie ça change le format correctement »). Each
 * press goes to the next format that changes something, and says its name.
 * A film without bars has nothing to enlarge (idea 3): its round goes on to
 * the whole picture, and says why when it was there already.
 */
export class ControlsPictureFormat {
    readonly available = computed(() => this.deps.capabilities().aspectRatio);
    /** The word of the format shown: a translation key, or the label itself. */
    readonly labelKey = computed(() =>
        this.keyOf(this.deps.state().aspectRatio)
    );

    constructor(private readonly deps: ControlsPictureFormatDeps) {}

    next(): void {
        this.deps.reveal();
        if (!this.available()) {
            return;
        }
        const { aspectRatio, aspectPresets, pictureRatio } = this.deps.state();
        const { clientWidth, clientHeight } = this.deps.host;
        const format = nextPictureFormat(
            aspectRatio,
            aspectPresets,
            pictureRatio,
            clientWidth / clientHeight
        );
        const commands = this.deps.commands();
        choosePictureFormat(commands, format, (chosen, bars) => {
            const nothing = bars !== null && !hasPictureBars(bars);
            const drawn = nothing ? 'no' : chosen;
            commands.setAspectRatio(drawn);
            this.deps.flash(
                'aspect_ratio',
                this.deps.translate(
                    nothing && aspectRatio === 'no'
                        ? NO_BARS
                        : this.keyOf(drawn)
                )
            );
        });
    }

    /** An unknown key translates to itself: « 16:9 » stays « 16:9 ». */
    private keyOf(format: string): string {
        return pictureFormatLabelKey(format) ?? format;
    }
}

/**
 * The picture button of the player controls, which pass themselves once the
 * two signals it reads at once are set (they come before it).
 */
export function pictureFormatOf(
    controls: PictureFormatControls,
    host: HTMLElement,
    translate: TranslateService
): ControlsPictureFormat {
    return new ControlsPictureFormat({
        state: controls.state,
        capabilities: controls.capabilities,
        host,
        translate: (key) => translate.instant(key),
        commands: () => controls.titleMemory.controller().commands,
        flash: (icon, label) => controls.feedback.flash(icon, label),
        reveal: () => controls.reveal(),
    });
}
