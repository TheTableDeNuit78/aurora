package fr.aurora.telephone.backend;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * Every skip of a film, for someone who did not watch it: where in the film, how long, what skipped and what came just
 * before. The player tells it as it goes, its pictures on a thread of their own. All in milliseconds.
 */
public final class Skips {

    public enum Kind {
        /** Pictures lost, or one that stayed: the phone did not follow. */
        PICTURE(false),
        /** The file has no picture there. */
        EMPTY(false),
        /** The film went further than the time that passed, or back. */
        LEAP(false),
        SOUND_MOVED(false),
        SOUND_MISSING(false),
        /** It waited with nothing left to read. */
        NETWORK(true),
        /** It waited with enough to read. */
        PLAYER(true),
        /** « − 30 s », « + 30 s ». */
        ASKED(true),
        /** The screen left, then found again. */
        RETURN(true),
        STOPPED(true);

        /** What comes before it and what comes after are two things. */
        private final boolean apart;

        Kind(boolean apart) {
            this.apart = apart;
        }
    }

    public static final class Line {
        public final Kind kind;
        /** Where in the film, and up to where. */
        public final long at;
        public final long until;
        /** How long; of a leap or a sound that moved, by how much. */
        public final long lasts;
        public final int lost;
        public final int times;
        /** Lost while it set off: the start, after a pause, after a move. */
        public final boolean settingOff;
        /** What had just happened, and how long before; null: nothing. */
        public final Kind after;
        public final long afterMs;
        /** Of a film that stopped. */
        public final String why;

        private Line(Kind kind, long at, long until, long lasts, int lost, int times, boolean settingOff, Kind after, long afterMs, String why) {
            this.kind = kind;
            this.at = at;
            this.until = until;
            this.lasts = lasts;
            this.lost = lost;
            this.times = times;
            this.settingOff = settingOff;
            this.after = after;
            this.afterMs = afterMs;
            this.why = why;
        }

        private boolean goesOnWith(Line next) {
            return settingOff == next.settingOff && Objects.equals(why, next.why) && Math.abs(next.at - until) <= TOGETHER_MS
                && (kind.apart || next.until - at <= LONGEST_LINE_MS);
        }

        private Line with(Line next) {
            return new Line(kind, at, next.until, lasts + next.lasts, lost + next.lost, times + next.times, settingOff, after, afterMs, why);
        }
    }

    /** An eye sees it. */
    static final long SEEN_MS = 250;
    static final long EMPTY_MS = 1000;
    /** Closer in the film, two of a kind are one line; not a whole film. */
    static final long TOGETHER_MS = 1000;
    static final long LONGEST_LINE_MS = 60_000;
    static final int MOST_LINES = 300;
    /** Less to read than that when it waits: the network. */
    static final long NOTHING_LEFT_MS = 1000;
    /** A wait that soon after a touch was asked for; a sound missing that soon after a wait is the same wait. */
    static final long SAME_MS = 1000;
    static final long AFTER_MS = 5000;
    private static final long NEVER = Long.MIN_VALUE / 2;

    private final List<Line> lines = new ArrayList<>();
    private int more;
    private int changes;
    private int lostTold;
    private int moves;
    private int returns;

    private boolean playing;
    private long playingSince;
    private long played;

    /** The last picture may be compared with the next one: it played all along. */
    private boolean compared;
    private long lastFilm;
    private long lastShown;
    private int lostSeen;

    private boolean ready;
    private boolean waits;
    private long waitsSince;
    private long waitsAt;
    private Kind waitsFor;
    private long waitEnded = NEVER;
    private long touchedAt = NEVER;
    private boolean gone;
    private long leftAt;

    private Kind cause;
    private long causeAt;
    /** The film does not play again yet: the cause counts from there. */
    private boolean causeHolds;

    /** A picture goes to the screen: its time in the film, when, and all the pictures this player has lost so far. */
    public synchronized void picture(long film, long now, int lostSoFar) {
        // A track chosen again counts from zero.
        int lost = lostSoFar < lostSeen ? lostSoFar : lostSoFar - lostSeen;
        lostSeen = lostSoFar;
        lostTold += lost;
        boolean follows = compared && playing;
        long from = lastFilm;
        long stayed = now - lastShown;
        long ahead = film - from - stayed;
        compared = playing;
        lastFilm = film;
        lastShown = now;
        if (!follows) {
            if (lost > 0) skipped(Kind.PICTURE, film, film, 0, lost, true, now);
        } else if (film < from || ahead >= SEEN_MS) {
            skipped(Kind.LEAP, from, film, Math.abs(ahead), lost, false, now);
        } else if (lost > 0 || -ahead >= SEEN_MS) {
            skipped(Kind.PICTURE, from, film, stayed, lost, false, now);
        } else if (film - from >= EMPTY_MS) {
            skipped(Kind.EMPTY, from, film, stayed, 0, false, now);
        }
    }

    public synchronized void playing(boolean plays, long now) {
        if (plays == playing) return;
        playing = plays;
        if (plays) {
            playingSince = now;
            if (causeHolds) causeAt = now;
            causeHolds = false;
        } else {
            played += now - playingSince;
            compared = false;
        }
    }

    /** It waits for more. `left`: what it still had to read. */
    public synchronized void waiting(long film, long left, long now) {
        if (!ready || waits || now - touchedAt < SAME_MS) return;
        waits = true;
        waitsSince = now;
        waitsAt = film;
        waitsFor = left < NOTHING_LEFT_MS ? Kind.NETWORK : Kind.PLAYER;
    }

    /** It has what it needs, whether it plays or not. */
    public synchronized void ready(long now) {
        ready = true;
        endWait(now);
    }

    /** « − 30 s », « + 30 s », to be said before the player moves. */
    public synchronized void moved(long from, long to, long now) {
        endWait(now);
        touchedAt = now;
        moves++;
        happened(Kind.ASKED, from, to, 0, null, now);
    }

    /** Another button that makes it wait: another sound, « Lire » after the end. */
    public synchronized void touched(long now) {
        touchedAt = now;
    }

    public synchronized void soundMoved(long film, long by, long now) {
        happened(Kind.SOUND_MOVED, film, film, by, null, now);
    }

    public synchronized void soundMissing(long film, long lasts, long now) {
        if (waits || !playing || now - waitEnded < SAME_MS) return;
        happened(Kind.SOUND_MISSING, film, film, Math.max(0, lasts), null, now);
    }

    public synchronized void stopped(long film, String why, long now) {
        endWait(now);
        ready = false;
        happened(Kind.STOPPED, film, film, 0, why, now);
    }

    /** The screen is left, its player with it: the next one counts from zero. No picture tells the last ones it lost. */
    public synchronized void leaving(long film, long now, int lostSoFar) {
        endWait(now);
        int lost = lostSoFar - lostSeen;
        if (lost > 0) {
            lostTold += lost;
            boolean stayed = compared && playing;
            skipped(Kind.PICTURE, stayed ? lastFilm : film, film, stayed ? now - lastShown : 0, lost, !stayed, now);
        }
        playing(false, now);
        ready = false;
        lostSeen = 0;
        gone = true;
        leftAt = film;
    }

    public synchronized void back(long away, long now) {
        if (!gone) return;
        gone = false;
        returns++;
        happened(Kind.RETURN, leftAt, leftAt, away, null, now);
    }

    public synchronized List<Line> lines() {
        return new ArrayList<>(lines);
    }

    /** Past MOST_LINES, counted only. */
    public synchronized int more() {
        return more;
    }

    /** Grows with each line: the same number, the same lines. */
    public synchronized int changes() {
        return changes;
    }

    /** All the pictures lost, in a line or in `more`. */
    public synchronized int lost() {
        return lostTold;
    }

    public synchronized int moves() {
        return moves;
    }

    public synchronized int returns() {
        return returns;
    }

    public synchronized long played(long now) {
        return playing ? played + now - playingSince : played;
    }

    private void endWait(long now) {
        if (!waits) return;
        waits = false;
        waitEnded = now;
        happened(waitsFor, waitsAt, waitsAt, now - waitsSince, null, now);
    }

    /** What may lose the pictures that follow. */
    private void happened(Kind kind, long at, long until, long lasts, String why, long now) {
        add(new Line(kind, at, until, lasts, 0, 1, false, null, 0, why));
        cause = kind;
        causeAt = now;
        causeHolds = kind.apart;
    }

    private void skipped(Kind kind, long at, long until, long lasts, int lost, boolean settingOff, long now) {
        long since = causeHolds ? 0 : Math.max(0, now - causeAt);
        boolean soon = cause != null && since <= AFTER_MS;
        add(new Line(kind, at, until, lasts, lost, 1, settingOff, soon ? cause : null, soon ? since : 0, null));
    }

    private void add(Line line) {
        changes++;
        for (int i = lines.size() - 1; i >= 0; i--) {
            Line last = lines.get(i);
            if (last.kind == line.kind) {
                if (!last.goesOnWith(line)) break;
                lines.set(i, last.with(line));
                return;
            }
            if (last.kind.apart || line.kind.apart) break;
        }
        if (lines.size() < MOST_LINES) lines.add(line);
        else more++;
    }
}
