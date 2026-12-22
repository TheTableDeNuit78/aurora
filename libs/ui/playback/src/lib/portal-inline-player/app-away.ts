/**
 * 4b-1 b — whether Aurora's window is away (`notes/maquettes-validees/
 * mini.html`, frame 2: « quand on réduit Aurora ou qu'on passe à une autre
 * fenêtre »): reduced or hidden (`visibilityState`), or another window in
 * front (the window lost the focus). A focus that moves into a frame of the
 * page leaves `document.hasFocus()` true, and a focus that bounces (a
 * window's switcher, a quick click elsewhere and back) is not an absence:
 * a lost focus counts once it has lasted `APP_AWAY_SETTLE_MS`. Back in
 * front, at once.
 */
export const APP_AWAY_SETTLE_MS = 250;

export class AppAway {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private current = false;

    constructor(
        private readonly document: Document,
        private readonly onChange: (away: boolean) => void,
        private readonly settleMs = APP_AWAY_SETTLE_MS
    ) {
        const view = document.defaultView;
        view?.addEventListener('blur', this.onBlur);
        view?.addEventListener('focus', this.onBack);
        document.addEventListener('visibilitychange', this.onBack);
        // Already away when it starts (a mini made while Aurora is behind).
        this.onBlur();
    }

    get away(): boolean {
        return this.current;
    }

    destroy(): void {
        this.clear();
        const view = this.document.defaultView;
        view?.removeEventListener('blur', this.onBlur);
        view?.removeEventListener('focus', this.onBack);
        this.document.removeEventListener('visibilitychange', this.onBack);
    }

    private readonly onBlur = (): void => {
        this.clear();
        this.timer = setTimeout(() => {
            this.timer = null;
            this.check();
        }, this.settleMs);
    };

    /** Focus, or shown or hidden: read now (hidden needs no wait). */
    private readonly onBack = (): void => {
        this.clear();
        if (this.isHidden() || this.hasFocus()) {
            this.check();
        } else {
            this.onBlur();
        }
    };

    private check(): void {
        const away = this.isHidden() || !this.hasFocus();
        if (away !== this.current) {
            this.current = away;
            this.onChange(away);
        }
    }

    private isHidden(): boolean {
        return this.document.visibilityState === 'hidden';
    }

    private hasFocus(): boolean {
        return this.document.hasFocus();
    }

    private clear(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }
}
