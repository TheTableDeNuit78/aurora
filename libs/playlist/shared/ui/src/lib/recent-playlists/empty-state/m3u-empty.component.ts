import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * « Playlists M3U » with no M3U playlist, drawn like the old Aurora's
 * `EcranVide` (T18, `notes/ecrans-ancien/playlists.md` §2-3): the floating
 * halo, « Aucune playlist M3U, et ce n'est pas un manque », the phrase, then
 * its two gestures. Each opens IPTVnator's add dialog on the matching M3U
 * form — the address, or the file — where the old app scrolled to its own.
 */
@Component({
    selector: 'app-m3u-empty',
    templateUrl: './m3u-empty.component.html',
    styleUrl: './m3u-empty.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIconModule, TranslatePipe],
})
export class M3uEmptyComponent {
    /** « Coller une adresse M3U ». */
    readonly pasteUrl = output<void>();
    /** « Ouvrir un fichier .m3u ». */
    readonly openFile = output<void>();
}
