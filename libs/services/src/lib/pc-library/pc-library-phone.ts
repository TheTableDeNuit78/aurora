import { Injectable } from '@angular/core';
import type { PcLibraryBridge } from '@iptvnator/shared/interfaces';

/** « Mes fichiers » of the PC that serves this page, read from its phone. */
@Injectable({ providedIn: 'root' })
export class PcLibraryPhone {
    /**
     * `null` on the PC, and on a page no PC serves. What a phone cannot do
     * (add a folder, open Windows' player) is absent from it.
     */
    bridge(): PcLibraryBridge | null {
        return null;
    }
}
