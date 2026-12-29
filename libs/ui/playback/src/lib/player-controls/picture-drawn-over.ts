import type { PictureOver, PicturePlace } from './picture-bars';

/**
 * Idea 3: what the player draws over its picture, for a photo of it. Words,
 * buttons and panels hide it; the black shades behind them, as wide as the
 * picture, only darken it: how much is read, so a bar and a dark sky are told
 * apart under them too.
 */
export function drawnOver(
    video: HTMLVideoElement,
    picture: DOMRectReadOnly
): PictureOver {
    const player =
        video.closest('app-portal-inline-player') ??
        video.closest('app-web-player-view') ??
        video.parentElement?.parentElement;
    const hidden: PicturePlace[] = [];
    const shades: PictureShade[] = [];
    const placeOf = (box: DOMRectReadOnly): PicturePlace => ({
        left: (box.left - picture.left) / picture.width,
        top: (box.top - picture.top) / picture.height,
        right: (box.right - picture.left) / picture.width,
        bottom: (box.bottom - picture.top) / picture.height,
    });
    const hide = (place: PicturePlace) => {
        if (
            place.right > 0 &&
            place.left < 1 &&
            place.bottom > 0 &&
            place.top < 1
        ) {
            hidden.push(place);
        }
    };
    if (saysLines(video)) {
        // The element draws its subtitles itself, in the bar as often as not.
        hide({ left: 0, top: 0.6, right: 1, bottom: 1 });
    }
    for (const element of Array.from(player?.querySelectorAll('*') ?? [])) {
        if (element === video || element.contains(video) || !shown(element)) {
            continue;
        }
        const style = getComputedStyle(element);
        const place = placeOf(element.getBoundingClientRect());
        const stops = shadeStops(style.backgroundImage);
        if (stops && place.left <= 0.01 && place.right >= 0.99) {
            const opacity = Number.parseFloat(style.opacity);
            shades.push({
                stops,
                top: place.top,
                bottom: place.bottom,
                opacity: Number.isFinite(opacity) ? opacity : 1,
            });
        } else if (
            element.matches('button, input, svg, img') ||
            painted(style)
        ) {
            hide(place);
        }
        for (const node of Array.from(element.childNodes)) {
            if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()) {
                const words = document.createRange();
                words.selectNodeContents(node);
                hide(placeOf(words.getBoundingClientRect()));
            }
        }
    }
    return {
        hidden,
        light: (at) =>
            shades.reduce((left, shade) => left * lightThrough(shade, at), 1),
    };
}

/** A black shade: its opacity at each stop, from its top to its bottom. */
export interface PictureShade {
    readonly stops: ReadonlyArray<ShadeStop>;
    readonly top: number;
    readonly bottom: number;
    readonly opacity: number;
}

interface ShadeStop {
    readonly at: number;
    readonly opacity: number;
}

/** The stops of a black shade going straight up or down; null for the rest. */
export function shadeStops(background: string): ShadeStop[] | null {
    const gradient =
        /^linear-gradient\((?:(to top|to bottom|0deg|180deg), )?(rgba?\(.+%)\)$/.exec(
            background
        );
    if (!gradient) {
        return null;
    }
    const upward = gradient[1] === 'to top' || gradient[1] === '0deg';
    const stops: ShadeStop[] = [];
    for (const stop of gradient[2].split(/,\s*(?=rgb)/)) {
        const read = /^rgba?\(0, 0, 0(?:, ([\d.]+))?\) ([\d.]+)%$/.exec(stop);
        if (!read) {
            return null;
        }
        const at = Number(read[2]) / 100;
        stops.push({
            at: upward ? 1 - at : at,
            opacity: read[1] === undefined ? 1 : Number(read[1]),
        });
    }
    return stops.length < 2 ? null : stops.sort((a, b) => a.at - b.at);
}

/** The share of the picture's light a shade lets through at a height. */
export function lightThrough(shade: PictureShade, at: number): number {
    const own = (at - shade.top) / (shade.bottom - shade.top);
    if (!(own >= 0 && own <= 1)) {
        return 1;
    }
    const { stops } = shade;
    const next = stops.findIndex((stop) => stop.at >= own);
    const below = stops[next < 0 ? stops.length - 1 : next];
    const above =
        stops[next <= 0 ? (next < 0 ? stops.length - 1 : 0) : next - 1];
    const share =
        below.at === above.at ? 0 : (own - above.at) / (below.at - above.at);
    const opacity = above.opacity + (below.opacity - above.opacity) * share;
    return 1 - opacity * shade.opacity;
}

/** Whether a subtitle line is on the screen now. */
function saysLines(video: HTMLVideoElement): boolean {
    return Array.from(video.textTracks ?? []).some(
        (track) =>
            track.mode === 'showing' && (track.activeCues?.length ?? 0) > 0
    );
}

/** On the screen, hidden parents and faded ones counted. */
function shown(element: Element): boolean {
    return (
        element.checkVisibility?.({
            checkOpacity: true,
            checkVisibilityCSS: true,
        }) ?? true
    );
}

/** A colour or an image one can see behind an element's words. */
function painted({ backgroundColor, backgroundImage }: CSSStyleDeclaration) {
    return (
        (backgroundImage !== '' && backgroundImage !== 'none') ||
        (backgroundColor !== '' &&
            backgroundColor !== 'transparent' &&
            !/(^rgba\(.*,|\/) 0\)$/.test(backgroundColor))
    );
}
