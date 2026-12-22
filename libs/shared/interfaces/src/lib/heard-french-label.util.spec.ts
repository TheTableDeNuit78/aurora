import { setCardTitleTranslator } from './card-title-translation.util';
import {
    providerTitleDisplay,
    titleDisplay,
} from './content-title-display.util';
import {
    isLabelledHeardFrench,
    setHeardFrenchLabel,
} from './heard-french-label.util';

// Hugo, 20 Dec 2026 at 01:55 (« les mettre en français et changer
// l'étiquette en français »): « NL - Amélie (2021) », heard in French, was
// framed « NL » under « Aussi en français ».
const HEARD = new Set([
    'NL - Synthetic Ghosts (2021)',
    'NF - Synthetic Dunes',
    'CAFR - Synthetic Snow (2019)',
    'Synthetic Plain (2020)',
]);

afterEach(() => {
    setHeardFrenchLabel(null);
    setCardTitleTranslator(null);
});

describe('the label of a title heard in French', () => {
    it('is the provider’s while nothing is installed', () => {
        expect(isLabelledHeardFrench('NL - Synthetic Ghosts (2021)')).toBe(
            false
        );
        expect(titleDisplay('NL - Synthetic Ghosts (2021)').language).toBe(
            'NL'
        );
    });

    it('is « FR », its name and its year kept', () => {
        setHeardFrenchLabel((title) => HEARD.has(title));
        const expected = {
            name: 'Synthetic Ghosts',
            cardName: 'Synthetic Ghosts (2021)',
            language: 'FR',
            year: 2021,
        };
        expect(titleDisplay('NL - Synthetic Ghosts (2021)')).toEqual(expected);
        expect(providerTitleDisplay('NL - Synthetic Ghosts (2021)')).toEqual(
            expected
        );
        // A platform's tag, or no tag at all: heard is heard.
        expect(titleDisplay('NF - Synthetic Dunes').language).toBe('FR');
        expect(titleDisplay('Synthetic Plain (2020)').language).toBe('FR');
    });

    it('leaves the titles not heard, and the ones already labelled in French', () => {
        setHeardFrenchLabel((title) => HEARD.has(title));
        expect(titleDisplay('NL - Synthetic Polder (2021)').language).toBe(
            'NL'
        );
        expect(titleDisplay(null).language).toBeNull();
        expect(isLabelledHeardFrench(null)).toBe(false);
        const quebec = titleDisplay('CAFR - Synthetic Snow (2019)');
        setHeardFrenchLabel(null);
        expect(titleDisplay('CAFR - Synthetic Snow (2019)')).toBe(quebec);
        expect(quebec.language).toBe('Québec');
    });

    it('asks again at every call, and answers a card with the same object', () => {
        let heard = false;
        setHeardFrenchLabel(() => heard);
        const before = titleDisplay('NL - Synthetic Ghosts (2021)');
        expect(before.language).toBe('NL');
        heard = true;
        const after = titleDisplay('NL - Synthetic Ghosts (2021)');
        expect(after.language).toBe('FR');
        expect(titleDisplay('NL - Synthetic Ghosts (2021)')).toBe(after);
        heard = false;
        expect(titleDisplay('NL - Synthetic Ghosts (2021)')).toBe(before);
    });

    it('stays « FR » under TMDB’s French name', () => {
        setHeardFrenchLabel((title) => HEARD.has(title));
        setCardTitleTranslator(() => 'Les Fantômes');
        expect(titleDisplay('NL - Synthetic Ghosts (2021)')).toMatchObject({
            cardName: 'Les Fantômes (2021)',
            language: 'FR',
        });
    });
});
