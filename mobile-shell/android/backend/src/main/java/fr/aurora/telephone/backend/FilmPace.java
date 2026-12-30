package fr.aurora.telephone.backend;

import java.net.HttpURLConnection;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;

/**
 * Leaves a connection that became slow, or that stopped dead: some providers send the start of a film fast, then
 * hardly faster than it plays, and a new connection starts fast again. One of these for a film, whatever its
 * connections.
 *
 * <p>Only the seconds spent waiting for the provider count. When the phone is what is slow, writing the film or busy
 * elsewhere, another connection would bring nothing more.
 */
final class FilmPace {

    /** What a connection can do is told by its first seconds, but for the very first. */
    private static final int SHOWN = 10;
    /** None is left before. */
    private static final int JUDGED = 20;
    private static final int LEAVES = 20;
    /** A second. Slower than that from its start, a connection proves nothing. */
    private static final long LEAST = 64 * 1024;
    /** Near the end of a film, another connection costs more than it brings. */
    private static final long WORTH = 16L * 1024 * 1024;

    private final long second;
    private final long least;
    private final long worth;

    private Thread watching;
    private boolean left;

    /** The connection, since its last second. */
    private long toCome;
    private long since;
    private long came;
    private long waited;
    private boolean waiting;
    private long waitingSince;

    /** Its seconds: how many, what the first ones brought, and each of the last ones. */
    private int seconds;
    private long first;
    private final long[] last = new long[SHOWN];

    /** The film: how slow the last connection left was, and how many were. */
    private long quit;
    private int leaves;

    FilmPace() {
        this(TimeUnit.SECONDS.toNanos(1), LEAST, WORTH);
    }

    /** @param second in nanoseconds. */
    FilmPace(long second, long least, long worth) {
        this.second = second;
        this.least = least;
        this.worth = worth;
    }

    // ---------------------------------------------------------- the connection
    /** @param toCome what it still has to bring; 0 when it is never to be left. */
    synchronized void watch(HttpURLConnection connection, long toCome) {
        opens(toCome, System.nanoTime());
        if (toCome < worth) return;
        watching = new Thread(() -> {
            if (isLeft()) connection.disconnect();
        }, "film-pace");
        watching.setDaemon(true);
        watching.start();
    }

    /** @return true when it was left from here. */
    synchronized boolean unwatch() {
        boolean was = left;
        left = false;
        watching = null;
        notifyAll();
        return was;
    }

    /** Once it is slow: true. Once nobody watches it any more: false. */
    private synchronized boolean isLeft() {
        Thread me = Thread.currentThread();
        try {
            while (watching == me) {
                long next = System.nanoTime() + second;
                for (long still; watching == me && (still = next - System.nanoTime()) > 0; ) TimeUnit.NANOSECONDS.timedWait(this, still);
                if (watching == me && slows(System.nanoTime())) {
                    left = true;
                    return true;
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return false;
    }

    // -------------------------------------------------------------- its seconds
    synchronized void opens(long toCome, long now) {
        this.toCome = toCome;
        since = now;
        came = 0;
        waited = 0;
        waiting = false;
        seconds = 0;
        first = 0;
    }

    synchronized void waits(long now) {
        waiting = true;
        waitingSince = now;
    }

    synchronized void came(int bytes, long now) {
        waiting = false;
        waited += now - waitingSince;
        came += Math.max(0, bytes);
    }

    /** One more second of it. True when another connection is worth it. */
    synchronized boolean slows(long now) {
        // Nothing may have come at all: it is still waited for.
        if (waiting) {
            waited += now - waitingSince;
            waitingSince = now;
        }
        long spent = Math.max(1, now - since);
        boolean byTheProvider = 2 * waited >= spent;
        long speed = came * second / spent;
        toCome -= came;
        since = now;
        came = 0;
        waited = 0;
        if (!byTheProvider) return false;

        if (seconds > 0 && seconds < SHOWN) first += speed;
        last[seconds++ % SHOWN] = speed;
        if (seconds < JUDGED) return false;
        long start = first / (SHOWN - 1);
        long current = Arrays.stream(last).sum() / SHOWN;
        if (start < least || 2 * current >= start || toCome < worth || leaves == LEAVES) return false;
        // The one before was left for nothing: this one started hardly faster.
        if (2 * start < 3 * quit) return false;
        quit = current;
        leaves++;
        return true;
    }
}
