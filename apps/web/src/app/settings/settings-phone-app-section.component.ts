import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { injectByteSizeText } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

/** What the app says of itself (AppPage.java); absent: Android did not tell. */
interface PhoneAppState {
    readonly version: string;
    readonly openedAt: number;
    readonly memory: number;
    /** A line each: the engine, the phone, why the app last closed. */
    readonly diagnostics: string;
    /** These screens came after the app's own: the ones before can come back. */
    readonly pageBefore?: boolean;
    /** The phone keeps the app from working once it is closed (6.8). */
    readonly heldBack?: boolean;
    readonly appBytes?: number;
    readonly dataBytes?: number;
    readonly imageBytes?: number;
    readonly wifiBytes?: number;
    readonly mobileBytes?: number;
    /** Of these, what was taken neither on the screen nor playing. */
    readonly wifiHiddenBytes?: number;
    readonly mobileHiddenBytes?: number;
    readonly smallWindow: boolean;
    readonly otherPlayer: boolean;
    readonly wifiOnly: boolean;
    readonly webDebug: boolean;
    /** One of `players`, or empty: asked each time. */
    readonly player: string;
    readonly players: readonly {
        readonly id: string;
        readonly label: string;
    }[];
}

/** The images leave the disk a moment after the app says they do. */
const IMAGES_GONE_MS = 1500;

/**
 * « L'app » (APK-MOBILE.md, 3.16), only in the phone app: what it takes, how
 * it is doing, and the settings it keeps itself. None of them is in the
 * page's form: each is told to the app at once.
 */
@Component({
    selector: 'app-settings-phone-app-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIconModule, MatSlideToggleModule, TranslateModule],
    templateUrl: './settings-phone-app-section.component.html',
    styleUrl: './settings-sync-block.scss',
    styles: `
        :host {
            display: grid;
            grid-template-columns: minmax(0, 1fr);
            gap: 24px;
        }
    `,
})
export class SettingsPhoneAppSectionComponent {
    private readonly translate = inject(TranslateService);
    private readonly size = injectByteSizeText();
    private asking?: ReturnType<typeof setTimeout>;

    readonly state = signal<PhoneAppState | null>(null);

    readonly space = computed(() => {
        const app = this.state();
        return [
            ...this.amount('SETTINGS.PHONE_APP.SPACE_APP', app?.appBytes),
            ...this.amount('SETTINGS.PHONE_APP.SPACE_DATA', app?.dataBytes),
            ...this.amount('SETTINGS.PHONE_APP.SPACE_IMAGES', app?.imageBytes),
        ];
    });

    readonly log = computed(() => {
        const app = this.state();
        if (!app) return [];
        const opened = new Date(app.openedAt).toLocaleString(
            this.translate.currentLang || 'fr',
            {
                day: 'numeric',
                month: 'long',
                hour: '2-digit',
                minute: '2-digit',
            }
        );
        return [
            { key: 'SETTINGS.PHONE_APP.VERSION', text: app.version },
            { key: 'SETTINGS.PHONE_APP.OPENED', text: opened },
            ...this.amount('SETTINGS.PHONE_APP.MEMORY', app.memory),
            ...this.amount('SETTINGS.PHONE_APP.WIFI', app.wifiBytes),
            ...this.amount(
                'SETTINGS.PHONE_APP.WIFI_HIDDEN',
                app.wifiHiddenBytes
            ),
            ...this.amount('SETTINGS.PHONE_APP.MOBILE', app.mobileBytes),
            ...this.amount(
                'SETTINGS.PHONE_APP.MOBILE_HIDDEN',
                app.mobileHiddenBytes
            ),
        ];
    });

    constructor() {
        const heard = (event: Event) => {
            const { order, args } = (event as CustomEvent).detail;
            if (order === 'appState') this.state.set(args[0]);
            // Back from Android: a player installed, room made.
            else if (order === 'back') this.tell('askApp');
        };
        window.addEventListener('aurora:app', heard);
        inject(DestroyRef).onDestroy(() => {
            window.removeEventListener('aurora:app', heard);
            clearTimeout(this.asking);
        });
        this.tell('askApp');
    }

    set(
        name:
            'smallWindow' | 'otherPlayer' | 'wifiOnly' | 'webDebug' | 'player',
        value: boolean | string
    ): void {
        this.state.update((app) => app && { ...app, [name]: value });
        // Two have their own order (SmallWindow.java, PhoneNetwork.java).
        if (name === 'smallWindow') this.tell('smallWindowAuto', value);
        else if (name === 'wifiOnly') this.tell('wifiOnly', value);
        else this.tell('setApp', name, value);
    }

    clearImages(): void {
        this.tell('clearImages');
        clearTimeout(this.asking);
        this.asking = setTimeout(() => this.tell('askApp'), IMAGES_GONE_MS);
    }

    /**
     * `shareReport`; `openBattery`, the phone's own page; `pageBefore`, which
     * opens this page again as it was; and `clearData`, which Android's own
     * window confirms.
     */
    tell(order: string, ...args: unknown[]): void {
        phoneApp()?.tell(order, ...args);
    }

    /** Its line, or none when Android did not tell. */
    private amount(key: string, bytes: number | undefined) {
        return bytes === undefined ? [] : [{ key, text: this.size(bytes) }];
    }
}
