/**
 * Idea 3: a photo of the picture the calling page shows, so its player can
 * measure the black bars of a film it may show but not read: one its provider
 * sends on to another address (tried on 24 Dec 2026: a film from the address
 * asked, the app's page reads itself). Taken on a press of the format button
 * only, kept nowhere: the page measures it and lets it go.
 */

import type { NativeImage, WebContents } from 'electron';
import type {
    ElectronBridgePicturePlace,
    ElectronBridgePictureStill,
} from '@iptvnator/shared/interfaces';

/** Wide enough to tell a bar to two pixels of a 1080p picture. */
const WIDEST_STILL = 960;

export async function photographPicture(
    page: Pick<WebContents, 'capturePage'>,
    place: unknown
): Promise<ElectronBridgePictureStill | null> {
    if (!isPlace(place)) {
        return null;
    }
    const window = await page.capturePage();
    const { width, height } = window.getSize();
    const x = Math.round(place.left * width);
    const y = Math.round(place.top * height);
    const cut = {
        x,
        y,
        width: Math.round(place.right * width) - x,
        height: Math.round(place.bottom * height) - y,
    };
    if (cut.width < 2 || cut.height < 2) {
        return null;
    }
    return stillOf(window.crop(cut), cut);
}

function stillOf(
    picture: NativeImage,
    size: { width: number; height: number }
): ElectronBridgePictureStill | null {
    const scale = Math.min(1, WIDEST_STILL / size.width);
    const width = Math.round(size.width * scale);
    const height = Math.round(size.height * scale);
    const data = picture.resize({ width, height }).toBitmap();
    return data.length === width * height * 4 ? { data, width, height } : null;
}

/** Four shares of the window, in order; anything else photographs nothing. */
function isPlace(value: unknown): value is ElectronBridgePicturePlace {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const { left, top, right, bottom } = value as Record<string, unknown>;
    return (
        isShare(left) &&
        isShare(top) &&
        isShare(right) &&
        isShare(bottom) &&
        left < right &&
        top < bottom
    );
}

/** A picture may touch the window's edge a hair outside it. */
function isShare(value: unknown): value is number {
    return typeof value === 'number' && value >= -0.01 && value <= 1.01;
}
