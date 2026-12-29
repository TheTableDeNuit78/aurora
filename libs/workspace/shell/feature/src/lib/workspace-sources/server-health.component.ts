import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    Injector,
    input,
    signal,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { formatCount } from '@iptvnator/pipes';
import { injectTranslationTick } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { touchPhone } from '@iptvnator/workspace/shell/util';
import { AccountFactsService } from './account-facts.service';
import type { AccountTimeLeft } from './account-poster';
import {
    HealthText,
    minutesSince,
    SERVER_HEALTH_MIN_ACCOUNTS,
    ServerHealthRow,
    serverHealthRows,
} from './server-health';
import { ServerHealthService } from './server-health.service';
import { ServerSpeedService } from './server-speed.service';

const KEY = 'WORKSPACE.SOURCES.ACCOUNT.';
const MEBIBYTE = 1024 * 1024;

/** His choice, open or folded, kept on this device. */
export const SERVER_HEALTH_OPEN_STORAGE_KEY = 'aurora-server-health-open';

/** « testés il y a N min » moves on while the table is open. */
const CLOCK_MS = 30_000;

function readOpen(): boolean {
    try {
        return localStorage.getItem(SERVER_HEALTH_OPEN_STORAGE_KEY) === '1';
    } catch {
        return false;
    }
}

/** The « Débit » cell: a word, or the button that measures. */
interface SpeedCell {
    readonly text: string;
    readonly button?: 'measure' | 'rate';
    readonly disabled?: boolean;
    readonly title?: string;
    /** Why the last measure gave nothing. */
    readonly problem?: string;
}

/** Why a measure gave nothing: the word in the cell, the sentence over it. */
const PROBLEM_KEYS = {
    full: 'HEALTH_FULL',
    'nothing-to-test': 'HEALTH_NOTHING',
    failed: 'HEALTH_FAILED',
} as const;

/**
 * « Santé des serveurs » (4-19), under the Comptes cards, folded at first:
 * `notes/fenetre-5-travail/4-19/sante-serveurs.html`, A. Nothing with a single
 * account, nor on a phone held upright (the table is the PC's).
 */
@Component({
    selector: 'app-server-health',
    imports: [TranslatePipe],
    templateUrl: './server-health.component.html',
    styleUrl: './server-health.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ServerHealthComponent {
    private readonly injector = inject(Injector);
    private readonly facts = inject(AccountFactsService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly phone = touchPhone();
    private readonly now = signal(Date.now());

    readonly accounts = input.required<readonly PlaylistMeta[]>();
    /** The account on the poster. */
    readonly openId = input<string | null>(null);

    readonly open = signal(readOpen());
    readonly shown = computed(
        () =>
            !this.phone() &&
            this.accounts().length >= SERVER_HEALTH_MIN_ACCOUNTS
    );

    /** Taken once the table opens: folded, the page costs what it did. */
    private health(): ServerHealthService {
        return this.injector.get(ServerHealthService);
    }
    private speeds(): ServerSpeedService {
        return this.injector.get(ServerSpeedService);
    }

    readonly testing = computed(() => this.open() && this.health().testing());
    readonly measures = computed(
        () => this.open() && this.speeds().available()
    );

    readonly tested = computed(() => {
        this.languageTick();
        if (!this.open()) return '';
        if (this.testing()) return this.t('HEALTH_TESTING');
        const minutes = minutesSince(
            this.accounts().map((account) => this.facts.readAt(account)),
            Math.max(this.now(), Date.now())
        );
        if (minutes === null) return '';
        return minutes === 0
            ? this.t('HEALTH_TESTED_NOW')
            : this.t('HEALTH_TESTED', { count: minutes });
    });

    readonly rows = computed(() => {
        this.languageTick();
        if (!this.open() || !this.shown()) return [];
        const health = this.health();
        const language =
            this.translate.currentLang || this.translate.defaultLang || 'fr';
        return serverHealthRows(
            this.accounts(),
            this.openId(),
            (account) => this.facts.factsOf(account),
            (account) => health.answersOf(account),
            Math.max(this.now(), Date.now())
        ).map((row) => ({
            ...row,
            causeText: row.cause && this.said(row.cause),
            mainText: this.said(row.main.text),
            backupsText: row.backups && this.said(row.backups.text),
            days: this.days(row.left, language),
            speed: this.speed(row, language),
        }));
    });

    constructor() {
        effect((onCleanup) => {
            if (!this.open()) return;
            const clock = setInterval(() => this.now.set(Date.now()), CLOCK_MS);
            onCleanup(() => clearInterval(clock));
        });
        inject(DestroyRef).onDestroy(() => {
            if (this.open()) this.speeds().stop();
        });
    }

    /** Opening it is asking: the accounts and their backups are read. */
    toggle(): void {
        const open = !this.open();
        this.open.set(open);
        try {
            localStorage.setItem(
                SERVER_HEALTH_OPEN_STORAGE_KEY,
                open ? '1' : '0'
            );
        } catch {
            // Not kept: folded again on the next visit.
        }
        if (open) this.retest();
        else this.speeds().stop();
    }

    retest(): void {
        void this.health().test(this.accounts());
    }

    measure(account: PlaylistMeta): void {
        void this.speeds().measure(account);
    }

    private t(key: string, params?: Record<string, unknown>): string {
        return this.translate.instant(KEY + key, params);
    }

    private said(text: HealthText): string {
        return this.t(`HEALTH_${text.key}`, text.params);
    }

    private days(left: AccountTimeLeft, language: string): string {
        switch (left.kind) {
            case 'active':
                return this.t(
                    left.days === 1 ? 'CARD_DAYS_ONE' : 'CARD_DAYS_OTHER',
                    { count: formatCount(left.days, language) }
                );
            case 'expired':
                return this.t('STATE_EXPIRED');
            case 'overdue':
                return this.t('CARD_OVERDUE');
            case 'disabled':
                return this.t('STATE_DISABLED');
            case 'checking':
                return '…';
            default:
                return '—';
        }
    }

    private speed(row: ServerHealthRow, language: string): SpeedCell {
        if (!this.measures() || !row.usable || !row.account.serverUrl) {
            return { text: '—' };
        }
        const service = this.speeds();
        const speed = service.speedOf(row.account);
        if (speed?.kind === 'running') {
            return { text: this.t('HEALTH_MEASURING') };
        }
        const busy = service.busy();
        const disabled = busy || service.running();
        if (speed?.kind === 'done') {
            return {
                button: 'rate',
                text: this.rate(speed.bytesPerSecond, language),
                disabled,
                title: this.t(busy ? 'HEALTH_BUSY' : 'HEALTH_MEASURE_AGAIN'),
            };
        }
        const problem = speed && PROBLEM_KEYS[speed.reason];
        return {
            button: 'measure',
            text: this.t('HEALTH_MEASURE'),
            disabled,
            title: this.t(
                busy ? 'HEALTH_BUSY' : (problem ?? 'HEALTH_MEASURE_HINT')
            ),
            problem: problem ? this.t(`${problem}_SHORT`) : '',
        };
    }

    /** « 8,4 Mo/s », the downloads' way of writing a rate. */
    private rate(bytesPerSecond: number, language: string): string {
        const inMega = bytesPerSecond >= MEBIBYTE;
        const value = new Intl.NumberFormat(language, {
            maximumFractionDigits: inMega ? 1 : 0,
        }).format(bytesPerSecond / (inMega ? MEBIBYTE : 1024));
        const unit = `DOWNLOADS.THROUGHPUT.UNIT.${inMega ? 'MB' : 'KB'}`;
        return `${value} ${this.translate.instant(unit)}${this.translate.instant(
            'DOWNLOADS.THROUGHPUT.PER_SECOND'
        )}`;
    }
}
