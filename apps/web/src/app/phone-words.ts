import { HttpClient } from '@angular/common/http';
import type { Injector } from '@angular/core';
import { TranslateService, type TranslationObject } from '@ngx-translate/core';
import { downloadsOnPhone } from '@iptvnator/services';

/**
 * The phone app keeps its films on a phone, with no recycle bin: where the PC
 * says « disque » or « corbeille », it has words of its own
 * (`assets/phone-words/`), laid over the others once the page runs: no start
 * carries any of this. The PC and a browser never ask for them; a file that
 * does not come leaves the others as they are.
 */
export function sayPhoneWords(injector: Injector): void {
    if (!downloadsOnPhone()) return;
    const http = injector.get(HttpClient);
    const translate = injector.get(TranslateService);
    const asked = new Set<string>();
    const lay = (lang: string) => {
        // Before the page's own words of that language, which come whole, they
        // would be replaced by them: `onLangChange` says when those are there.
        if (asked.has(lang) || !translate.translations[lang]) return;
        asked.add(lang);
        http.get<TranslationObject>(
            `./assets/phone-words/${lang}.json`
        ).subscribe({
            next: (words) => translate.setTranslation(lang, words, true),
            error: () => asked.delete(lang),
        });
    };
    translate.onLangChange.subscribe(({ lang }) => lay(lang));
    lay(translate.currentLang);
}
