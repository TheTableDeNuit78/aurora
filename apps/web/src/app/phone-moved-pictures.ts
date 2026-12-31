import {
    PHONE_MOVED_PICTURES,
    phoneMovedPictures,
    pictureAddressNow,
    type MovedSites,
} from '@iptvnator/shared/interfaces/moved-picture-sites';

type Page = Window & typeof globalThis;

/** The sites in force: every account's. */
let moved: MovedSites = {};
let redirected = false;

/**
 * 4.66: in the phone app, a picture whose site moved is asked of its new site
 * (`moved-picture-sites`), as the PC's network does for its pages. Android has
 * no such network to ask, so it is done where an address is set: one place for
 * some fifty templates, and no request to a site that no longer answers. The
 * page is left as it is while no site moved.
 */
export function showMovedPictures(page: Page): void {
    const follow = () => {
        moved = Object.assign(
            {},
            ...Object.values(phoneMovedPictures(page.localStorage)).map(
                ({ sites }) => sites
            )
        );
        if (redirected || Object.keys(moved).length === 0) return;
        redirected = true;
        redirectImages(page.HTMLImageElement.prototype);
        redirectBackgrounds(page.CSSStyleDeclaration.prototype);
    };
    follow();
    page.addEventListener(PHONE_MOVED_PICTURES, follow);
}

/**
 * `src` as Angular sets it, by property or by attribute. The page still reads
 * back the address it set, as on the PC: it compares it with its own, to know
 * which picture came (`PosterArrivalDirective`) and which site is alive
 * (`PosterTwins`).
 */
function redirectImages(image: HTMLImageElement): void {
    const src = Object.getOwnPropertyDescriptor(image, 'src');
    const { getAttribute, setAttribute } = image;
    const asked = new WeakMap<HTMLImageElement, string>();
    const now = (element: HTMLImageElement, url: string): string => {
        const address = pictureAddressNow(url, moved);
        if (address === url) asked.delete(element);
        else asked.set(element, url);
        return address;
    };
    Object.defineProperty(image, 'src', {
        ...src,
        set(this: HTMLImageElement, url: string) {
            src?.set?.call(this, now(this, url));
        },
    });
    image.setAttribute = function (name: string, value: string) {
        setAttribute.call(
            this,
            name,
            name === 'src' ? now(this, value) : value
        );
    };
    image.getAttribute = function (name: string) {
        const value = getAttribute.call(this, name);
        if (name !== 'src' || value === null) return value;
        return asked.get(this) ?? value;
    };
}

/** The blurred logo behind a channel's card on the home page. */
function redirectBackgrounds(style: CSSStyleDeclaration): void {
    const { setProperty } = style;
    style.setProperty = function (name, value, priority) {
        const picture =
            name === 'background-image' && /^url\((.+)\)$/.exec(value ?? '');
        setProperty.call(
            this,
            name,
            picture ? `url(${pictureAddressNow(picture[1], moved)})` : value,
            priority
        );
    };
}
