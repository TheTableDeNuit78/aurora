import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { formatCount } from '@iptvnator/pipes';
import {
    injectTranslationTick,
    PlaylistStorageBackend,
} from '@iptvnator/services';
import {
    accountDate,
    isXtreamAccountPlaylist,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { touchPhone } from '@iptvnator/workspace/shell/util';
import { AccountFactsService } from './account-facts.service';
import {
    accountBackupCount,
    AccountBigLine,
    accountBigLine,
    accountConnectionsLine,
    AccountFacts,
    accountServerLine,
    accountInitials,
    accountPill,
    accountState,
    AccountState,
    accountTimeLeft,
    accountTimeline,
    AccountTimeLeft,
    compareByUrgency,
    isUrgent,
    splitBold,
} from './account-poster';

const KEY = 'WORKSPACE.SOURCES.ACCOUNT.';

/** The catalogue of the open account, once counted (T19d). */
export interface AccountCatalogue {
    readonly movies: number;
    readonly series: number;
    readonly live: number;
}

/** A card's avatar gradient: blue, amber, then grey for an account that cannot play. */
type AvatarTone = 'blue' | 'amber' | 'grey';

interface AccountCard {
    readonly account: PlaylistMeta;
    readonly title: string;
    readonly initials: string;
    readonly tone: AvatarTone;
    readonly state: AccountState;
    readonly stateText: string;
    readonly days: string;
    readonly daysNote: string;
    readonly urgent: boolean;
    readonly ended: boolean;
    readonly connections: string;
}

/**
 * T19 « Comptes », the mock-up Hugo validated on 17 Nov 2026 at 13:22
 * (`notes/maquettes-validees/comptes.html`, Idée 6): the open account as a
 * poster — its name, its state, Préparer / Modifier / the bin; the time left
 * in very large type; the sentence with its end date; the timeline from today
 * to that date with Aurora's warning; then its connections, its server and its
 * catalogue —, and the other accounts as small cards under it, most urgent
 * first, a click making one the open account.
 */
@Component({
    selector: 'app-account-poster',
    imports: [NgTemplateOutlet, TranslatePipe],
    templateUrl: './account-poster.component.html',
    // The phone's sheet after the PC's: its rules, all in the phone's
    // query, win by coming later (`comptes.html`).
    styleUrls: [
        './account-poster.component.scss',
        './account-poster-phone.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountPosterComponent {
    private readonly facts = inject(AccountFactsService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly storage = inject(PlaylistStorageBackend);

    /**
     * A phone held upright (`TOUCH_PHONE_MEDIA`), followed as it turns: the
     * account in a card, the mock-up's legend and boxes (`comptes.html`).
     */
    readonly phone = touchPhone();

    /**
     * A phone held upright whose accounts live on the PC (`kind()` other than
     * IndexedDB: `PlaylistsService` writes them there). Editing, deleting,
     * adding and cleaning would write on the PC: they stay there, with the
     * passwords, and the mock-up's note says so (`comptes.html:113-116`) —
     * the rule of the Settings' Backup, hidden on the phone (Hugo, 7 Dec 2026
     * at 21:36: « les trucs utiles pour letel pour les reglages met le pareil
     * pour les autres ecrans »). A method, not a `computed`: `kind()` reads
     * no signal, so it is asked again at each check; a phone that keeps its
     * own library, the PC and a phone on its side keep every button.
     */
    pcOwned(): boolean {
        return this.phone() && this.storage.kind() !== 'indexeddb';
    }

    readonly account = input.required<PlaylistMeta>();
    readonly others = input<readonly PlaylistMeta[]>([]);
    /** Préparer re-imports the catalogue; IPTVnator offers it for Xtream accounts. */
    readonly canPrepare = input(false);
    /** Idea 159: his things are on this PC, or this phone, where one account can take them from another. */
    readonly canTakeOver = input(false);
    /** A refresh, an import or a delete holds the account: Préparer and the bin wait. */
    readonly busy = input(false);
    /**
     * The open account's catalogue: `null` while it is counted (« … »),
     * `unknown` where nothing is stored to count (« — »).
     */
    readonly catalogue = input<AccountCatalogue | 'unknown' | null>(null);
    /**
     * C184 a: a delete under way, as IPTVnator's list row showed it before
     * S2-6 (`SourceDeleteProgressService`) — its step (empty: no delete), its
     * share once the database counts it, and Stop where it can be cancelled.
     */
    readonly deleteStep = input('');
    readonly deleteProgress = input<number | null>(null);
    readonly canStopDelete = input(false);
    /**
     * C188 b (Hugo, 29 Nov 2026 at 02:04: « Du coup, fais le B que tu avais
     * choisi »): the sources last seen not responding, or that their provider
     * says are over. With the poster alone, IPTVnator's « Nettoyer les
     * sources inactives » has no list header to sit on: it comes by
     * « Ajouter un compte », only when there is something to clean (0: none).
     */
    readonly cleanCount = input(0);
    /**
     * Idea 159 (Hugo, 22 Dec 2026): the accounts this one can take his
     * favourites, history and resume points from, the one ending first at
     * the head, as their cards. Xtream only, where `canTakeOver`.
     */
    readonly takeoverFrom = computed(() =>
        this.canTakeOver()
            ? this.cards()
                  .map(({ account }) => account)
                  .filter((account) => isXtreamAccountPlaylist(account))
            : []
    );
    /** His titles are looked for in this account's catalogue: it must be there. */
    readonly takeoverReady = computed(() => {
        const counts = this.catalogue();
        return (
            !this.busy() &&
            !!counts &&
            counts !== 'unknown' &&
            counts.movies + counts.series + counts.live > 0
        );
    });

    readonly choose = output<PlaylistMeta>();
    readonly prepare = output<PlaylistMeta>();
    readonly edit = output<PlaylistMeta>();
    readonly remove = output<PlaylistMeta>();
    readonly stopDelete = output<PlaylistMeta>();
    readonly add = output<void>();
    readonly takeOver = output<readonly PlaylistMeta[]>();
    readonly clean = output<void>();

    private language(): string {
        return this.translate.currentLang || this.translate.defaultLang || 'fr';
    }

    private t(key: string, params?: Record<string, unknown>): string {
        return this.translate.instant(KEY + key, params);
    }

    readonly poster = computed(() => {
        this.languageTick();
        const account = this.account();
        const facts = this.facts.factsOf(account);
        const left = accountTimeLeft(facts, Date.now());
        const pill = accountPill(facts, left);
        const language = this.language();
        const timeline = accountTimeline(
            left,
            isXtreamAccountPlaylist(account)
        );
        // An account that is over plays nothing: « — », as on its card.
        const ended = left.kind === 'expired' || left.kind === 'disabled';
        const connections = ended
            ? null
            : accountConnectionsLine(facts.connections);
        return {
            title: account.title,
            state: accountState(pill),
            stateText: this.stateText(pill),
            big: this.bigText(accountBigLine(left)),
            sentence: splitBold(this.sentence(left, language)),
            timeline:
                timeline && left.kind === 'active'
                    ? {
                          warnAtPercent: timeline.warnAtPercent,
                          warns: this.t('WARNS', {
                              days: timeline.warningDays,
                          }),
                          end: accountDate(left.ends, language),
                      }
                    : null,
            connections: connections
                ? {
                      value: connections.value,
                      detail:
                          connections.detail === 'FREE'
                              ? this.t(
                                    connections.free === 1
                                        ? 'CONNECTIONS_FREE_ONE'
                                        : 'CONNECTIONS_FREE_OTHER',
                                    { count: connections.free }
                                )
                              : this.t(`CONNECTIONS_${connections.detail}`),
                  }
                : { value: facts.reach === 'checking' ? '…' : '—', detail: '' },
            server: this.serverText(facts, accountBackupCount(account)),
            catalogue: this.catalogueText(language),
        };
    });

    private serverText(
        facts: AccountFacts,
        backups: number
    ): { value: string; detail: string } {
        const line = accountServerLine(facts, backups);
        return { value: line.value, detail: this.t(line.key, line.params) };
    }

    readonly cards = computed<readonly AccountCard[]>(() => {
        this.languageTick();
        const language = this.language();
        const now = Date.now();
        // Blue, amber, blue… among the accounts that still play; one that is
        // over is grey and does not take a colour (the mock-up's Chalet).
        let toned = 0;
        return this.others()
            .map((account) => ({
                account,
                title: account.title,
                left: accountTimeLeft(this.facts.factsOf(account), now),
            }))
            .sort(compareByUrgency)
            .map(({ account, title, left }) => {
                const ended =
                    left.kind === 'expired' || left.kind === 'disabled';
                const tone: AvatarTone = ended
                    ? 'grey'
                    : toned++ % 2 === 0
                      ? 'blue'
                      : 'amber';
                return this.card(account, title, left, tone, language);
            });
    });

    private card(
        account: PlaylistMeta,
        title: string,
        left: AccountTimeLeft,
        tone: AvatarTone,
        language: string
    ): AccountCard {
        const facts = this.facts.factsOf(account);
        const pill = accountPill(facts, left);
        const ended = left.kind === 'expired' || left.kind === 'disabled';
        let days = '—';
        let daysNote = '';
        if (left.kind === 'active') {
            days = this.t(
                left.days === 1 ? 'CARD_DAYS_ONE' : 'CARD_DAYS_OTHER',
                {
                    // « 26 704 jours », never « 26704 » (an account to 2099).
                    count: formatCount(left.days, language),
                }
            );
            daysNote = this.t(
                left.days === 1 ? 'CARD_LEFT_ONE' : 'CARD_LEFT_OTHER'
            );
        } else if (left.kind === 'expired') {
            days = this.t('STATE_EXPIRED');
            daysNote = left.since
                ? this.t('CARD_EXPIRED_SINCE', {
                      date: accountDate(left.since, language, false),
                  })
                : '';
        } else if (left.kind === 'overdue') {
            days = this.t('CARD_OVERDUE');
            daysNote = this.t('CARD_EXPIRED_SINCE', {
                date: accountDate(left.since, language, false),
            });
        } else if (left.kind === 'disabled') {
            days = this.t('STATE_DISABLED');
        } else if (left.kind === 'no-date') {
            daysNote = this.t('CARD_NO_DATE');
        } else if (left.kind === 'checking') {
            days = '…';
        }
        const connections =
            ended || !facts.connections
                ? '—'
                : facts.connections.max > 0
                  ? `${facts.connections.active} / ${facts.connections.max}`
                  : `${facts.connections.active}`;
        return {
            account,
            title,
            initials: accountInitials(title),
            tone,
            state: accountState(pill),
            stateText: this.stateText(pill),
            days,
            daysNote,
            // Red: under two weeks, or over (expired or disabled).
            urgent: isUrgent(left) || ended,
            ended,
            connections,
        };
    }

    private stateText(left: AccountTimeLeft): string {
        switch (left.kind) {
            case 'active':
            case 'overdue':
            case 'no-date':
                return this.t('STATE_ACTIVE');
            case 'expired':
                return this.t('STATE_EXPIRED');
            case 'disabled':
                return this.t('STATE_DISABLED');
            case 'unreachable':
                return this.t('STATE_UNREACHABLE');
            case 'checking':
                return this.t('STATE_CHECKING');
        }
    }

    private bigText(line: AccountBigLine): string {
        switch (line.key) {
            case 'MONTHS':
                return this.t('BIG_MONTHS', { count: line.count });
            case 'DAYS':
                return this.t(
                    line.count === 1 ? 'BIG_DAYS_ONE' : 'BIG_DAYS_OTHER',
                    { count: line.count }
                );
            case 'CHECKING':
                return '…';
            default:
                return this.t(`BIG_${line.key}`);
        }
    }

    /** The sentence under the big line; its date in bold, as the mock-up. */
    private sentence(left: AccountTimeLeft, language: string): string {
        switch (left.kind) {
            case 'active':
                return this.t('ACTIVE_UNTIL', {
                    date: accountDate(left.ends, language),
                });
            case 'expired':
                return left.since
                    ? this.t('EXPIRED_ON', {
                          date: accountDate(left.since, language),
                      })
                    : this.t('EXPIRED_NO_DATE');
            case 'overdue':
                return this.t('OVERDUE_SENTENCE', {
                    date: accountDate(left.since, language),
                });
            case 'disabled':
                return this.t('DISABLED_SENTENCE');
            case 'no-date':
                return this.t('NO_DATE_SENTENCE');
            case 'unreachable':
                return this.t('UNREACHABLE_SENTENCE');
            case 'checking':
                return this.t('CHECKING_SENTENCE');
        }
    }

    private catalogueText(language: string): { value: string; detail: string } {
        const counts = this.catalogue();
        if (!counts) return { value: '…', detail: '' };
        if (counts === 'unknown') return { value: '—', detail: '' };
        if (counts.movies + counts.series + counts.live === 0) {
            return {
                value: '—',
                // It names the button only where the page draws it: without
                // Préparer, the count is the PC's, and so is the re-import.
                detail: this.t(
                    this.canPrepare() ? 'CATALOGUE_EMPTY' : 'CATALOGUE_EMPTY_PC'
                ),
            };
        }
        const plural = (count: number, base: string) =>
            this.t(count === 1 ? `${base}_ONE` : `${base}_OTHER`, {
                count: formatCount(count, language),
            });
        return {
            value: plural(counts.movies, 'CATALOGUE_MOVIES'),
            detail: `${plural(counts.series, 'CATALOGUE_SERIES')} · ${plural(
                counts.live,
                'CATALOGUE_LIVE'
            )}`,
        };
    }
}
