import { keepPhoneMovedPictures } from '@iptvnator/shared/interfaces/moved-picture-sites';
import { showMovedPictures } from './phone-moved-pictures';

const OLD = 'http://old.invalid';
const NEW = 'http://new.invalid:8080';

describe('the pictures whose site moved, in the phone app (4.66)', () => {
    const src = () =>
        Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');

    it('leaves the page as it is while no site moved; from the first one found, asks its pictures of the new site, and the page reads back the address it set', () => {
        const asItWas = src();
        showMovedPictures(window);
        expect(src()).toEqual(asItWas);

        keepPhoneMovedPictures(localStorage, 'account', {
            at: 1,
            sites: { [OLD]: NEW },
        });
        const image = new Image();
        image.src = `${OLD}/l/a%20b.png?v=2`;
        expect(image.src).toBe(`${NEW}/l/a%20b.png?v=2`);
        expect(image.getAttribute('src')).toBe(`${OLD}/l/a%20b.png?v=2`);
        // As `[attr.src]` sets it.
        image.setAttribute('src', `${OLD}/c.png`);
        image.setAttribute('alt', `${OLD}/c.png`);
        expect(image.src).toBe(`${NEW}/c.png`);
        expect(image.getAttribute('src')).toBe(`${OLD}/c.png`);
        expect(image.getAttribute('alt')).toBe(`${OLD}/c.png`);
        // Another site's, on the same element: nothing left of the one before.
        for (const same of ['https://posters.invalid/a.jpg', 'assets/a.svg']) {
            image.src = same;
            expect(image.getAttribute('src')).toBe(same);
        }
        image.removeAttribute('src');
        expect(image.getAttribute('src')).toBeNull();

        // The blurred logo behind a channel's card.
        const { style } = document.createElement('span');
        style.setProperty('background-image', `url(${OLD}/l/1.png)`);
        expect(style.getPropertyValue('background-image')).toContain(
            `${NEW}/l/1.png`
        );
        style.setProperty('background-image', 'url(https://other.invalid/1)');
        expect(style.getPropertyValue('background-image')).toContain(
            'https://other.invalid/1'
        );
        style.setProperty('color', 'red');
        expect(style.getPropertyValue('color')).toBe('red');

        // The account leaves, or its old site answers again.
        keepPhoneMovedPictures(localStorage, 'account', null);
        image.src = `${OLD}/c.png`;
        expect(image.src).toBe(`${OLD}/c.png`);
    });
});
