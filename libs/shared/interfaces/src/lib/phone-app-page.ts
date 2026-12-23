/**
 * What the phone app's helpers use of the page. Typed by hand: the server
 * (`apps/web-backend`) compiles this library too, without the browser's types.
 */
export interface PhoneAppPage {
    addEventListener(type: string, listener: (event: Event) => void): void;
    readonly document: {
        readonly fullscreenElement: { readonly tagName: string } | null;
    };
    readonly location: {
        readonly pathname: string;
        readonly search: string;
        readonly hash: string;
    };
    readonly history: {
        readonly state: Record<string, unknown> | null;
        replaceState(state: unknown, unused: string): void;
    };
}

/** Only once `phoneApp()` answered: there is a page then. */
export function phoneAppPage(): PhoneAppPage {
    return globalThis as unknown as PhoneAppPage;
}
