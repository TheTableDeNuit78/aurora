import { DestroyRef, inject, Signal, signal } from '@angular/core';

/**
 * A phone held upright, as the shell asks it (`TOUCH_PHONE_MEDIA`, in
 * `libs/workspace/shell/util`): this shared library may not import the
 * workspace's (the module boundaries, `eslint.config.mjs`), so it keeps its
 * own copy, and `phone-upright.spec.ts` keeps the two the same.
 */
export const PHONE_UPRIGHT_MEDIA =
    '(hover: none) and (pointer: coarse) and (max-width: 699px)';

/**
 * Whether the device is a phone held upright, following it when it turns.
 * Called in an injection context: the listener goes with its owner. Without
 * `matchMedia` (jest without a fake), false.
 */
export function phoneUpright(): Signal<boolean> {
    const destroyRef = inject(DestroyRef);
    const query =
        typeof globalThis.matchMedia === 'function'
            ? globalThis.matchMedia(PHONE_UPRIGHT_MEDIA)
            : null;
    const phone = signal(query?.matches === true);
    if (query) {
        const onChange = () => phone.set(query.matches);
        query.addEventListener('change', onChange);
        destroyRef.onDestroy(() =>
            query.removeEventListener('change', onChange)
        );
    }
    return phone.asReadonly();
}
