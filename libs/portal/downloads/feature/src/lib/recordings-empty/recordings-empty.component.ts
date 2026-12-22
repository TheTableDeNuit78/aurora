import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * The Recordings tab when nothing has been recorded yet, drawn like the old
 * Aurora's `EcranVide` (T17, `notes/ecrans-ancien/enregistrements.md`): the
 * floating halo, the title, the phrase, the gesture cards, then the footer —
 * what will show here, and where the files go. The two gestures this app has
 * get a card: a guide programme scheduled, then the integrated player's
 * record button; the old whole-series rule does not exist here. The cards
 * lead nowhere: the guide belongs to an open account.
 */
@Component({
    selector: 'app-recordings-empty',
    templateUrl: './recordings-empty.component.html',
    styleUrl: './recordings-empty.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIconModule, TranslatePipe],
})
export class RecordingsEmptyComponent {
    /** The chosen recording folder; empty means the system Downloads. */
    readonly folder = input('');
}
