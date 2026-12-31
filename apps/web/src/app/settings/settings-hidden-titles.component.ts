import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { XtreamHiddenTitlesService } from '@iptvnator/portal/xtream/data-access';

/** The rows before « Voir les N autres », as the old list (`SP:616`). */
export const HIDDEN_TITLES_SHOWN = 12;

/**
 * Réglages ▸ Général ▸ « Titres masqués » (C73 B 3/3, Hugo, 18 Nov 2026 at
 * 20:05: « la liste dans les Réglages »). The old app kept them in a text
 * field of quoted names; this lists them the way it listed its hidden
 * categories (`notes/ecrans-ancien/reglages-1.md` § 7): its screen on 58 px,
 * the name cut on one line, « Réafficher » — at once, as there —, the latest
 * first (the one just hidden is the one looked for), twelve, then the rest.
 * A channel of Direct (C704 A) is one row for all its versions.
 */
@Component({
    selector: 'app-settings-hidden-titles',
    imports: [TranslatePipe],
    template: `
        @let titles = latestFirst();
        @if (titles.length === 0) {
            <p class="hidden-titles__empty" data-test-id="hidden-titles-empty">
                {{ 'SETTINGS.HIDDEN_TITLES_EMPTY' | translate }}
            </p>
        } @else {
            <h5 class="hidden-titles__count" data-test-id="hidden-titles-count">
                {{
                    'SETTINGS.HIDDEN_TITLES_COUNT'
                        | translate: { count: titles.length }
                }}
            </h5>
            <ul class="hidden-titles__list">
                @for (title of shown(); track title.type + ':' + title.name) {
                    <li
                        class="hidden-titles__row"
                        data-test-id="hidden-title-row"
                    >
                        <span class="hidden-titles__family">{{
                            families[title.type] | translate
                        }}</span>
                        <span
                            class="hidden-titles__name"
                            [attr.title]="title.name"
                            >{{ title.name }}</span
                        >
                        <button
                            type="button"
                            class="hidden-titles__button"
                            data-test-id="hidden-title-show"
                            [attr.aria-label]="
                                'SETTINGS.HIDDEN_TITLES_SHOW_ONE'
                                    | translate: { name: title.name }
                            "
                            (click)="hidden.unhide(title)"
                        >
                            {{ 'SETTINGS.HIDDEN_TITLES_SHOW' | translate }}
                        </button>
                    </li>
                }
            </ul>
            @if (rest() > 0) {
                <button
                    type="button"
                    class="hidden-titles__button hidden-titles__more"
                    data-test-id="hidden-titles-more"
                    (click)="all.set(true)"
                >
                    {{
                        'SETTINGS.HIDDEN_TITLES_MORE'
                            | translate: { count: rest() }
                    }}
                </button>
            }
        }
    `,
    styles: `
        :host {
            display: block;
            min-width: 0;
        }

        /* « muted small » of the old app: 12 px, the dim grey. */
        .hidden-titles__empty,
        .hidden-titles__family {
            margin: 0;
            font-size: 12px;
            color: var(--app-muted-color);
        }

        /* Its h3.sectionTitle inside the settings: 12 px, bold, grey. */
        .hidden-titles__count {
            margin: 0;
            font-size: 12px;
            font-weight: 700;
            letter-spacing: -0.01em;
            color: var(--app-muted-color);
        }

        /* Never wider than its box, which cuts what overflows. */
        .hidden-titles__list {
            display: grid;
            grid-template-columns: repeat(
                auto-fill,
                minmax(min(380px, 100%), 1fr)
            );
            gap: 2px 12px;
            margin: 10px 0 0;
            padding: 0;
            list-style: none;
        }

        /* One step above its card, as the old row (#1a1a22 on #15151c):
           the settings card is already --app-widget-bg here, so the row
           takes IPTVnator's nested-block tint (the favourites' conflicts). */
        .hidden-titles__row {
            display: flex;
            align-items: center;
            gap: 10px;
            min-width: 0;
            padding: 7px 10px;
            border-radius: 9px;
            background: var(--app-hover-overlay);
            font-size: 13px;
        }

        .hidden-titles__family {
            flex: none;
            width: 58px;
        }

        .hidden-titles__name {
            flex: 1;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        /* « btn small ghost »: no fill, no border; filled on hover. */
        .hidden-titles__button {
            flex: none;
            padding: 5px 9px;
            border: 1px solid transparent;
            border-radius: 8px;
            background: transparent;
            color: inherit;
            font: inherit;
            font-size: 13px;
            white-space: nowrap;
            cursor: pointer;
            app-region: no-drag;
        }

        .hidden-titles__button:hover {
            background: var(--app-card-hover-bg);
        }

        .hidden-titles__more {
            margin-top: 6px;
        }

        /* A phone held upright (settings-phone.scss), some 300px for a row:
           its screen above the name, which wraps instead of being cut
           (C473 A); « Réafficher » beside both, drawn the same but as tall
           as a finger (3.31). */
        @media (hover: none) and (pointer: coarse) and (max-width: 699px) {
            .hidden-titles__row {
                display: grid;
                grid-template-columns: minmax(0, 1fr) auto;
                gap: 0 10px;
            }

            .hidden-titles__family {
                align-self: end;
                width: auto;
            }

            .hidden-titles__name {
                grid-row: 2;
                align-self: start;
                overflow-wrap: anywhere;
                white-space: normal;
            }

            .hidden-titles__button {
                grid-row: 1 / span 2;
                grid-column: 2;
                min-width: 48px;
                min-height: 48px;
            }
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsHiddenTitlesComponent {
    protected readonly hidden = inject(XtreamHiddenTitlesService);
    protected readonly all = signal(false);
    /** The screen each one left, as the menu on the left names it. */
    protected readonly families = {
        vod: 'PORTALS.MOVIES',
        series: 'PORTALS.SERIES',
        live: 'WORKSPACE.DASHBOARD.TYPE_LIVE',
    } as const;

    protected readonly latestFirst = computed(() =>
        [...this.hidden.titles()].reverse()
    );
    protected readonly shown = computed(() =>
        this.all()
            ? this.latestFirst()
            : this.latestFirst().slice(0, HIDDEN_TITLES_SHOWN)
    );
    protected readonly rest = computed(
        () => this.latestFirst().length - this.shown().length
    );
}
