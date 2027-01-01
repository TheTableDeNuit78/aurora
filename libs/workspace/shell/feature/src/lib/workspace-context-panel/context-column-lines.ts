import {
    effect,
    inject,
    Injectable,
    signal,
    type Signal,
    type Type,
} from '@angular/core';
import type { ContextForeignHiddenChipComponent } from './components/context-foreign-hidden-chip.component';
import type { ContextFrenchHiddenNoticeComponent } from './components/context-french-hidden-notice.component';

/**
 * The lines the column of Films, Séries and Direct adds to its list, each in
 * a file of its own, with an Xtream list only: none at startup.
 */
export interface ColumnLines {
    /** « ⊘ 122 d'une autre langue », under « Tout ». */
    readonly foreign: Type<ContextForeignHiddenChipComponent>;
    /** « Tes 16 catégories en français sont cachées », at the top. */
    readonly french: Type<ContextFrenchHiddenNoticeComponent>;
}

/**
 * Read once, kept by the app and not by this file: each test has an app of its
 * own, where nothing is read yet, in whatever order the night plays them
 * (`--randomize`).
 */
@Injectable({ providedIn: 'root' })
export class ColumnLinesFiles {
    private readonly read = signal<ColumnLines | null>(null);
    readonly lines = this.read.asReadonly();

    /** Both files. The shell asks for them at rest, before the first click. */
    async load(): Promise<void> {
        const [chip, notice] = await Promise.all([
            import('./components/context-foreign-hidden-chip.component'),
            import('./components/context-french-hidden-notice.component'),
        ]);
        this.read.update(
            (kept) =>
                kept ?? {
                    foreign: chip.ContextForeignHiddenChipComponent,
                    french: notice.ContextFrenchHiddenNoticeComponent,
                }
        );
    }
}

/**
 * The lines, for a column: once loaded, from its first image. A deferred
 * block asks `import()` again, which answers late even for a file already
 * there: « ⊘ 122 d'une autre langue » came 41 to 58 ms after the list at the
 * first click of every launch, the last thing to change on the page (30 Dec
 * 2026, 5-FILMS-1ER-CLIC-PROFIL-NEUF-F7).
 */
export function injectColumnLines(
    wanted: () => boolean
): Signal<ColumnLines | null> {
    const files = inject(ColumnLinesFiles);
    effect(() => {
        if (files.lines() || !wanted()) return;
        files
            .load()
            // Without them the column stays as it is.
            .catch((error) => console.warn('[ColumnLines] Not loaded', error));
    });
    return files.lines;
}
