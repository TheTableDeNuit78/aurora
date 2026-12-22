import {
    computed,
    Directive,
    effect,
    ElementRef,
    HostAttributeToken,
    inject,
    InjectionToken,
    Renderer2,
    Signal,
} from '@angular/core';

/**
 * What the settings page tells its rows: which ones differ from their
 * default, saved or not (the summary's « N changés »), and the chip's text.
 */
export interface SettingsChangedRows {
    readonly rows: Signal<ReadonlySet<string>>;
    readonly label: Signal<string>;
}

export const SETTINGS_CHANGED_ROWS = new InjectionToken<SettingsChangedRows>(
    'SETTINGS_CHANGED_ROWS'
);

/**
 * The mock-up's « changé » chip (reglages.html, `.change`) after the title of
 * a settings row whose value is not its default. A row is any element with
 * a `data-setting-id`; one without a title (a list) gets no chip. Without the
 * settings page around it (a section rendered alone), it does nothing.
 */
@Directive({
    // It follows the rows' own `data-setting-id` attribute (the settings
    // search, the command palette and the focus on a revealed row read it
    // too), so its selector can be neither camelCase nor `app`-prefixed.
    // eslint-disable-next-line @angular-eslint/directive-selector
    selector: '[data-setting-id]',
    host: { '[class.setting-item--changed]': 'changed()' },
})
export class SettingChangedDirective {
    private readonly id = inject(new HostAttributeToken('data-setting-id'));
    private readonly page = inject(SETTINGS_CHANGED_ROWS, { optional: true });
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly renderer = inject(Renderer2);
    private chip: HTMLElement | null = null;
    // A space before the chip, so a screen reader says « title changé », not
    // « titlechangé »; the title is a flex box, where it takes no room.
    private space: Text | null = null;

    readonly changed = computed(() => this.page?.rows().has(this.id) ?? false);

    constructor() {
        effect(() => {
            const changed = this.changed();
            const label = this.page?.label() ?? '';
            if (!changed) {
                this.space?.remove();
                this.chip?.remove();
                this.space = this.chip = null;
                return;
            }
            // Its own title, not one of a row nested inside it.
            const title = [
                ...this.host.nativeElement.querySelectorAll(
                    '.setting-item__meta > :is(h3, h4)'
                ),
            ].find(
                (heading) =>
                    heading.closest('[data-setting-id]') ===
                    this.host.nativeElement
            );
            if (!title) {
                return;
            }
            if (!this.chip || !this.space) {
                this.space = this.renderer.createText(' ') as Text;
                this.chip = this.renderer.createElement('span') as HTMLElement;
                this.renderer.addClass(this.chip, 'setting-change');
            }
            this.renderer.setProperty(this.chip, 'textContent', label);
            if (this.chip.parentElement !== title) {
                this.renderer.appendChild(title, this.space);
                this.renderer.appendChild(title, this.chip);
            }
        });
    }
}
