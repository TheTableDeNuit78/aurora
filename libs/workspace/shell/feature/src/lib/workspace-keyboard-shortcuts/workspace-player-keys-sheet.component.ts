import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ViewEncapsulation,
    computed,
    inject,
    signal,
} from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslateService } from '@ngx-translate/core';
import {
    PLAYER_KEY_ROWS,
    PlayerKeyRow,
    cleanPlayerKeyBindings,
    effectivePlayerKeys,
    isPlayerKeyRowChanged,
    playerKeyConflict,
    playerKeyOf,
    playerKeyRefusal,
    setPlayerKey,
} from '@iptvnator/portal/shared/util';
import { SettingsStore, injectTranslationTick } from '@iptvnator/services';
import type {
    PlayerKeyBindings,
    PlayerKeySlot,
} from '@iptvnator/shared/interfaces';

const T = 'WORKSPACE.SHORTCUTS.SHEET.';

/** Keys that are not one printable character, by their translated name. */
const NAMED_KEYS: Readonly<Record<string, string>> = {
    Space: 'SPACE',
    Enter: 'ENTER',
    Backspace: 'BACKSPACE',
    Delete: 'DELETE',
    Insert: 'INSERT',
    Home: 'HOME',
    End: 'END',
    PageUp: 'PAGE_UP',
    PageDown: 'PAGE_DOWN',
};

const ARROWS: Readonly<Record<string, string>> = {
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓',
};

const ROW_KEYS: Readonly<Record<PlayerKeyRow['id'], string>> = {
    'play-pause': 'PLAY_PAUSE',
    seek: 'SEEK',
    'toggle-fullscreen': 'TOGGLE_FULLSCREEN',
    'adjust-volume': 'ADJUST_VOLUME',
    'mute-audio': 'MUTE_AUDIO',
};

/** What a waiting pair asks for, side by side. */
const STEP_KEYS: Readonly<Partial<Record<PlayerKeySlot, string>>> = {
    'play-pause': 'FIRST_KEY',
    'play-pause-alt': 'SECOND_KEY',
    'seek-back': 'SEEK_BACK',
    'seek-forward': 'SEEK_FORWARD',
    'volume-up': 'VOLUME_UP',
    'volume-down': 'VOLUME_DOWN',
};

interface Waiting {
    row: PlayerKeyRow;
    step: number;
    refusal: 'modifier' | 'reserved' | null;
}

interface Conflict {
    slot: PlayerKeySlot;
    key: string;
    other: PlayerKeySlot;
}

/** Each slot's row; the rows cover every slot once (keyboard-shortcut-bindings.spec). */
const ROW_OF_SLOT = new Map<PlayerKeySlot, PlayerKeyRow>();
for (const row of PLAYER_KEY_ROWS) {
    for (const slot of row.slots) ROW_OF_SLOT.set(slot, row);
}

function rowOf(slot: PlayerKeySlot): PlayerKeyRow {
    const row = ROW_OF_SLOT.get(slot);
    if (!row) throw new Error(`No player key row for ${slot}`);
    return row;
}

/**
 * "Tes touches" (mock-up raccourcis.html, idea 6, validated by Hugo on
 * 17 Nov 2026 at 13:22): each player shortcut can take another key.
 * « Changer » waits for a key; a key another shortcut uses asks first
 * (« Échanger les deux » / « Garder X »); a changed shortcut wears
 * « changé »; « Remettre les touches d'origine » brings IPTVnator's keys
 * back. Each change is saved at once with the settings
 * (`playerKeyBindings`), which every player reads.
 */
@Component({
    selector: 'app-workspace-player-keys-sheet',
    imports: [MatIconModule],
    templateUrl: './workspace-player-keys-sheet.component.html',
    styleUrl: './workspace-player-keys-sheet.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    // The panel and its veil live outside the component (the dialog's
    // overlay): every selector of the sheet starts with `player-keys-sheet`.
    encapsulation: ViewEncapsulation.None,
})
export class WorkspacePlayerKeysSheetComponent {
    private readonly settingsStore = inject(SettingsStore);
    private readonly translate = inject(TranslateService);
    private readonly translationTick = injectTranslationTick();
    private readonly dialogRef = inject(
        MatDialogRef<WorkspacePlayerKeysSheetComponent>
    );

    readonly bindings = signal<PlayerKeyBindings>(
        cleanPlayerKeyBindings(this.settingsStore.playerKeyBindings?.())
    );
    readonly waiting = signal<Waiting | null>(null);
    readonly conflict = signal<Conflict | null>(null);

    readonly view = computed(() => {
        this.translationTick();
        const bindings = this.bindings();
        const keys = effectivePlayerKeys(bindings);
        const waiting = this.waiting();
        const conflict = this.conflict();
        const rows = PLAYER_KEY_ROWS.map((row) => {
            const rowWaiting = waiting?.row.id === row.id ? waiting : null;
            const isWaiting = rowWaiting !== null;
            return {
                id: row.id,
                row,
                label: this.text(`ROWS.${ROW_KEYS[row.id]}`),
                detail: this.optionalText(`DETAILS.${ROW_KEYS[row.id]}`),
                keys: row.slots.map((slot) => ({
                    slot,
                    text: this.keyText(keys[slot]),
                })),
                changed: isPlayerKeyRowChanged(bindings, row),
                waiting: isWaiting,
                waitText: rowWaiting ? this.waitText(rowWaiting, conflict) : '',
                pressed:
                    isWaiting && conflict ? this.keyText(conflict.key) : null,
                conflict:
                    isWaiting && conflict
                        ? this.conflictView(conflict, keys)
                        : null,
            };
        });
        const changed = rows.filter((row) => row.changed).length;
        return {
            title: this.text('TITLE'),
            reset: this.text('RESET'),
            finish: this.text('FINISH'),
            change: this.text('CHANGE'),
            cancel: this.text('CANCEL'),
            changedTag: this.text('CHANGED'),
            summary: [
                this.text('SUMMARY', { count: rows.length }),
                ...(changed > 0
                    ? [
                          this.text(
                              changed === 1 ? 'CHANGED_ONE' : 'CHANGED_OTHER',
                              { count: changed }
                          ),
                      ]
                    : []),
            ].join(' · '),
            changed,
            rows,
        };
    });

    private readonly onKeydown = (event: KeyboardEvent): void =>
        this.handleKeydown(event);

    constructor() {
        // Capture on window, before any other listener: while a row waits,
        // the pressed key belongs to the sheet alone — not to the player
        // under the veil, the dialog's Escape or the help key.
        window.addEventListener('keydown', this.onKeydown, true);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener('keydown', this.onKeydown, true)
        );
    }

    change(row: PlayerKeyRow): void {
        this.conflict.set(null);
        this.waiting.set({ row, step: 0, refusal: null });
    }

    cancel(): void {
        this.conflict.set(null);
        this.waiting.set(null);
    }

    swap(): void {
        const conflict = this.conflict();
        if (!conflict) {
            return;
        }
        this.save(setPlayerKey(this.bindings(), conflict.slot, conflict.key));
        this.conflict.set(null);
        this.nextStep();
    }

    keep(): void {
        this.conflict.set(null);
        this.nextStep();
    }

    resetAll(): void {
        this.cancel();
        this.save({});
    }

    finish(): void {
        this.dialogRef.close();
    }

    private handleKeydown(event: KeyboardEvent): void {
        const waiting = this.waiting();
        if (!waiting) {
            return;
        }
        if (this.conflict()) {
            // The two buttons answer; Escape keeps the old key.
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopImmediatePropagation();
                this.keep();
            }
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === 'Escape') {
            this.cancel();
            return;
        }
        const refusal = playerKeyRefusal(event);
        if (refusal) {
            this.waiting.set({ ...waiting, refusal });
            return;
        }
        const slot = waiting.row.slots[waiting.step];
        const key = playerKeyOf(event);
        if (effectivePlayerKeys(this.bindings())[slot] === key) {
            this.nextStep();
            return;
        }
        const other = playerKeyConflict(this.bindings(), slot, key);
        if (other && !waiting.row.slots.includes(other)) {
            this.conflict.set({ slot, key, other });
            return;
        }
        // Free, or held by the other side of this pair, which the next step
        // asks for anyway: a plain change (a swap inside the pair).
        this.save(setPlayerKey(this.bindings(), slot, key));
        this.nextStep();
    }

    private nextStep(): void {
        const waiting = this.waiting();
        if (!waiting || waiting.step + 1 >= waiting.row.slots.length) {
            this.waiting.set(null);
            return;
        }
        this.waiting.set({
            ...waiting,
            step: waiting.step + 1,
            refusal: null,
        });
    }

    private save(next: PlayerKeyBindings): void {
        const clean = cleanPlayerKeyBindings(next);
        this.bindings.set(clean);
        // The store keeps the value in memory even when the disk refuses,
        // and says so itself (`storageFailure`).
        void this.settingsStore
            .updateSettings({ playerKeyBindings: clean })
            .catch(() => undefined);
    }

    private waitText(waiting: Waiting, conflict: Conflict | null): string {
        if (conflict) {
            return this.text('PRESSED');
        }
        if (waiting.refusal === 'modifier') {
            return this.text('REFUSED_MODIFIER');
        }
        if (waiting.refusal === 'reserved') {
            return this.text('REFUSED_RESERVED');
        }
        const step =
            waiting.row.slots.length > 1
                ? STEP_KEYS[waiting.row.slots[waiting.step]]
                : undefined;
        return this.text(step ? `STEP.${step}` : 'PRESS_A_KEY');
    }

    private conflictView(
        conflict: Conflict,
        keys: Readonly<Record<PlayerKeySlot, string>>
    ) {
        const key = this.keyText(conflict.key);
        const old = this.keyText(keys[conflict.slot]);
        const mine = this.text(`ROWS.${ROW_KEYS[rowOf(conflict.slot).id]}`);
        const theirs = this.text(`ROWS.${ROW_KEYS[rowOf(conflict.other).id]}`);
        return {
            title: this.text('CONFLICT_TITLE', { key, action: theirs }),
            detail: this.text('CONFLICT_SWAP', {
                first: mine,
                key,
                second: theirs,
                old,
            }),
            swap: this.text('SWAP'),
            keep: this.text('KEEP', { key: old }),
        };
    }

    private keyText(key: string): string {
        if (ARROWS[key]) {
            return ARROWS[key];
        }
        if (NAMED_KEYS[key]) {
            return this.translate.instant(
                `WORKSPACE.SHORTCUTS.KEY_NAMES.${NAMED_KEYS[key]}`
            );
        }
        return key;
    }

    private text(key: string, params?: Record<string, unknown>): string {
        return this.translate.instant(T + key, params);
    }

    private optionalText(key: string): string | null {
        const value = this.text(key);
        return value === T + key ? null : value;
    }
}
