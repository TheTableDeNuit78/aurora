import { computed, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '../translation-tick';
import { formatByteAmount } from './byte-amount';

/** « 1,2 Go »: the number never parts from its unit. */
const NO_BREAK_SPACE = '\u00a0';

/** The same text outside a template, in the language given. */
export function byteSizeText(
    translate: TranslateService,
    bytes: number | undefined,
    language = translate.currentLang || translate.defaultLang || 'fr'
): string {
    const amount = formatByteAmount(bytes, language);
    return (
        amount.value +
        NO_BREAK_SPACE +
        translate.instant('DOWNLOADS.THROUGHPUT.UNIT.' + amount.unit)
    );
}

/**
 * A size in the language shown — « 1,5 Mo » in French, « 1.5 MB » in
 * English —, for every size the app writes: IPTVnator's fixed « 1.5 MB » stayed
 * on a French screen (the series dialog, the offline detail, then the chosen
 * playlist file and the TMDB cache).
 * Read in a template or a `computed`, the text follows a language change.
 * Call it in an injection context.
 */
export function injectByteSizeText(): (bytes: number | undefined) => string {
    const translate = inject(TranslateService);
    const languageChange = injectTranslationTick();
    const language = computed(() => {
        languageChange();
        return translate.currentLang || translate.defaultLang || 'fr';
    });
    return (bytes) => byteSizeText(translate, bytes, language());
}
