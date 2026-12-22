/**
 * The media query of a phone or tablet: a touch screen as the main pointer,
 * nothing that hovers. A desktop with a mouse or a touchpad never matches,
 * even with a touch screen beside it, so the PC keeps its own layout.
 */
export const TOUCH_PHONE_QUERY = '(hover: none) and (pointer: coarse)';

/**
 * Whether the app runs on a phone (the hosted page opened from the PC's QR
 * code). Unlike the compact layout, which follows the player's width, this
 * holds in landscape too, where a phone is wider than the compact breakpoint.
 */
export function isTouchPhone(): boolean {
    return (
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia(TOUCH_PHONE_QUERY).matches
    );
}
