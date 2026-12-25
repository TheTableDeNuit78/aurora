/**
 * The downloads on Aurora's icon near the clock (Hugo, 25 Dec 2026, #2950:
 * « dans la barre a droite de l'horlogue quand un film se dl ou est en pause
 * le logo fait rien »). Windows draws a bar under a taskbar icon by itself
 * (`download-icon.ts`); near the clock an app has only its picture, so the bar
 * is drawn on it, in the same colours: green, yellow when paused, red when one
 * failed.
 */
import { nativeImage, screen } from 'electron';
import { join } from 'node:path';
import type { IconProgress } from '../events/database/download-icon-progress';
import { appIconDirectory, currentAppIconContext } from './app-icon';

/** The icon near the clock, in pixels, on a screen at 100 %. */
const TRAY_ICON_SIZE = 16;
/** Aurora's icon as drawn for each size: the pictures inside its .ico. */
const DRAWN_SIZES = [16, 32, 48, 64];

type Rgb = readonly [red: number, green: number, blue: number];

const COLOURS: Record<IconProgress['mode'], Rgb> = {
    normal: [0x22, 0xc5, 0x5e],
    indeterminate: [0x22, 0xc5, 0x5e],
    paused: [0xfa, 0xcc, 0x15],
    error: [0xef, 0x44, 0x44],
};
/** Between the logo and the bar. */
const GAP: Rgb = [0x14, 0x14, 0x14];
/** What is still to come keeps the colour, darker: at 2 % it is seen too. */
const TO_COME = 0.35;

/** How many of the bar's `size` columns are full; one at least. */
function fullColumns(progress: IconProgress, size: number): number {
    return Math.min(size, Math.max(1, Math.round(progress.value * size)));
}

/**
 * The bar over the last rows of a `size` × `size` picture, in the four bytes a
 * pixel (blue, green, red, opacity) `NativeImage.toBitmap()` gives on Windows.
 */
export function drawBar(
    pixels: Buffer,
    size: number,
    progress: IconProgress
): Buffer {
    const drawn = Buffer.from(pixels);
    const height = Math.round((size * 3) / 16);
    const gapRow = size - height - 1;
    const full = fullColumns(progress, size);
    const colour = COLOURS[progress.mode];
    const toCome = colour.map((part) => Math.round(part * TO_COME));

    for (let row = gapRow; row < size; row++) {
        for (let column = 0; column < size; column++) {
            const [red, green, blue] =
                row === gapRow ? GAP : column < full ? colour : toCome;
            drawn.set([blue, green, red, 0xff], (row * size + column) * 4);
        }
    }
    return drawn;
}

/** Aurora's icon at the size Windows shows near the clock, with the bar. */
export function trayIconWithBar(progress: IconProgress): Electron.NativeImage {
    const size = Math.round(
        TRAY_ICON_SIZE * screen.getPrimaryDisplay().scaleFactor
    );
    const drawnSize =
        DRAWN_SIZES.find((candidate) => candidate >= size) ??
        DRAWN_SIZES[DRAWN_SIZES.length - 1];
    const file = join(
        appIconDirectory(currentAppIconContext()),
        `icon-${drawnSize}.png`
    );
    const picture = nativeImage.createFromPath(file);
    if (picture.isEmpty()) {
        throw new Error(`Aurora's icon could not be read: ${file}`);
    }
    const sized =
        drawnSize === size
            ? picture
            : picture.resize({ width: size, height: size, quality: 'best' });
    return nativeImage.createFromBitmap(
        drawBar(sized.toBitmap(), size, progress),
        { width: size, height: size }
    );
}
