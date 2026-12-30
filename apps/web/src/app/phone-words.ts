import type { HttpClient } from '@angular/common/http';
import {
    mergeDeep,
    type TranslateLoader,
    type TranslationObject,
} from '@ngx-translate/core';
import { TranslateHttpLoader } from '@ngx-translate/http-loader';
import { downloadsOnPhone } from '@iptvnator/services';
import { catchError, forkJoin, map, of, type Observable } from 'rxjs';

/**
 * The app's words. The phone app keeps its films on a phone, with no recycle
 * bin: where the PC says « disque » or « corbeille », it has words of its own
 * (`assets/phone-words/`), laid over the others. The PC and a browser never ask
 * for them; one that does not come leaves the others as they are.
 */
export function wordsLoader(http: HttpClient): TranslateLoader {
    const words = new TranslateHttpLoader(http, './assets/i18n/', '.json');
    const phone = new TranslateHttpLoader(
        http,
        './assets/phone-words/',
        '.json'
    );
    return {
        getTranslation(lang: string): Observable<TranslationObject> {
            const all = words.getTranslation(lang);
            if (!downloadsOnPhone()) return all;
            return forkJoin([
                all,
                phone.getTranslation(lang).pipe(catchError(() => of({}))),
            ]).pipe(map(([its, over]) => mergeDeep(its, over)));
        },
    };
}
