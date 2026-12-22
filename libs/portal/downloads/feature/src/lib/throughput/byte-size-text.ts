import { computed, inject } from '@angular/core';
import { injectTranslationTick } from '@iptvnator/services';
import { TranslateService } from '@ngx-translate/core';
import { formatByteAmount } from './throughput-format';

/** « 1,2 Go »: the number never parts from its unit. */
const NO_BREAK_SPACE = '\u00a0';

/**
 * A size in the language shown — « 1,5 Mo » in French, « 1.5 MB » in
 * English —, written like the queue and the library already write theirs
 * (`sizesText`, `sizeText`): for the recordings, the series dialog and the
 * offline detail, which kept IPTVnator's fixed « 1.5 MB » on a French screen.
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
    return (bytes) => {
        const amount = formatByteAmount(bytes, language());
        return (
            amount.value +
            NO_BREAK_SPACE +
            translate.instant('DOWNLOADS.THROUGHPUT.UNIT.' + amount.unit)
        );
    };
}
