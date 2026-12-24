import { inject, Injectable } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { injectCollectionAccount } from './global-collection-ahead';

/**
 * Films, Séries or Direct about to open (`BAR_PAGE_AHEAD`): what their first
 * click asks the database before showing the lists the home page read is asked
 * as the pointer reaches their tab. An Xtream account alone reads ahead.
 */
@Injectable({ providedIn: 'root' })
export class CatalogTabAhead {
    private readonly account = injectCollectionAccount();
    private readonly store = inject(XtreamStore);

    async ask(): Promise<void> {
        const id = this.account.id();
        if (id && this.account.portalType() === 'xtream') {
            await this.store.askWarmContentAhead(id);
        }
    }
}
