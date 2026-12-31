import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { MatIcon } from '@angular/material/icon';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    M3uPlaylistsShownService,
    PlaylistActions,
    StalkerPortalsShownService,
} from '@iptvnator/m3u-state';
import {
    announceContentLanguageChange,
    SettingsStore,
} from '@iptvnator/services';
import { PasswordVisibilityToggleDirective } from '@iptvnator/ui/components/password-visibility-toggle';
import type { PlaylistType } from '../../add-playlist-menu/playlist-type';
import { formatWelcomeDate, WelcomeKind } from './welcome-account.logic';
import { createWelcomeM3uChecks } from './welcome-m3u-checks';
import { createWelcomeXtreamChecks } from './welcome-xtream-checks';

/**
 * The welcome without any account (3B-BIENVENUE-MAQUETTE, « La vérification
 * qui parle »): an Xtream account or an M3U list, checked while typed, added
 * from here. The Stalker portal and a file on this PC open the add dialog.
 * `inDialog`: the same screen in the « Ajouter un compte » box of Comptes
 * (3R-AJOUTER-COMPTE-NOTRE-ECRAN-F5), which brings the title and the margins.
 */
@Component({
    selector: 'app-welcome-account',
    templateUrl: './welcome-account.component.html',
    styleUrls: [
        './welcome-account.component.scss',
        // T-TEL-PREMIER-LANCEMENT: a phone held upright, after the PC's.
        './welcome-account-phone.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatIcon,
        NgTemplateOutlet,
        PasswordVisibilityToggleDirective,
        ReactiveFormsModule,
        TranslatePipe,
    ],
    host: {
        class: 'welcome-account',
        '[class.welcome-account--dialog]': 'inDialog()',
        'data-test-id': 'welcome-account',
    },
})
export class WelcomeAccountComponent {
    private readonly store = inject(Store);
    private readonly settings = inject(SettingsStore);
    private readonly translate = inject(TranslateService);

    readonly inDialog = input(false);
    /** `file` and `stalker`: the add dialog takes over. */
    readonly addPlaylistClicked = output<PlaylistType>();
    /** The account or the list is sent to the store: the box closes on it. */
    readonly accountAdded = output<void>();
    /** « Portails Stalker » (C546 D): the Stalker link, only when shown. */
    readonly stalkerShown = inject(StalkerPortalsShownService).shown;
    /** « Playlists M3U » (#3309): hidden, an Xtream account is the only kind. */
    readonly m3uShown = inject(M3uPlaylistsShownService).shown;

    readonly kind = signal<WelcomeKind>('xtream');
    readonly xtream = createWelcomeXtreamChecks((ms) =>
        formatWelcomeDate(
            ms,
            this.translate.currentLang || this.translate.defaultLang || 'fr'
        )
    );
    readonly m3u = createWelcomeM3uChecks(() => this.accountAdded.emit());
    readonly showBackup = signal(false);
    readonly frenchOnly = computed(
        () => this.settings.showFrenchContentOnly?.() !== false
    );
    readonly lines = computed(() =>
        this.kind() === 'xtream' ? this.xtream.lines() : this.m3u.lines()
    );
    readonly error = computed(() =>
        this.kind() === 'xtream' ? this.xtream.error() : this.m3u.error()
    );
    /** « répond · 48 ms » in the address field. */
    readonly serverMs = computed(() => {
        const outcome = this.xtream.outcome();
        return outcome?.state === 'ok' ? outcome.ms : null;
    });

    selectKind(kind: WelcomeKind): void {
        if (kind === this.kind() || this.m3u.importer.pending()) return;
        this.kind.set(kind);
        if (kind === 'm3u') {
            this.xtream.suspend();
            this.m3u.resume();
        } else {
            this.m3u.suspend();
            this.xtream.resume();
        }
    }

    openDialog(type: PlaylistType): void {
        this.addPlaylistClicked.emit(type);
    }

    /** C353 a: once written, the account opens the Accueil (not Films). */
    connectXtream(): void {
        const playlist = this.xtream.take();
        if (!playlist) return;
        this.store.dispatch(
            PlaylistActions.addPlaylist({ playlist, landing: 'dashboard' })
        );
        this.accountAdded.emit();
    }

    /** The get.php address of an Xtream account, added as one. */
    useXtreamHint(): void {
        const hint = this.m3u.hint();
        if (!hint) return;
        this.selectKind('xtream');
        this.xtream.connection.setValue({
            serverUrl: hint.serverUrl ?? '',
            username: hint.username ?? '',
            password: hint.password ?? '',
        });
    }

    onXtreamSubmit(event: Event): void {
        event.preventDefault();
        this.connectXtream();
    }

    onM3uSubmit(event: Event): void {
        event.preventDefault();
        void this.m3u.connect();
    }

    onFrenchOnly(event: Event): void {
        void this.setFrenchOnly((event.target as HTMLInputElement).checked);
    }

    async setFrenchOnly(checked: boolean): Promise<void> {
        await this.settings.updateSettings({ showFrenchContentOnly: checked });
        // The database worker filters too (as Settings ▸ Catalogue does).
        await window.electron
            ?.updateSettings?.(this.settings.getSettings())
            ?.catch(() => undefined);
        announceContentLanguageChange();
    }
}
