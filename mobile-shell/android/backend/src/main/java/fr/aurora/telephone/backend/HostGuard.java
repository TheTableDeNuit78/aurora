package fr.aurora.telephone.backend;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Asks nothing more, for 30 seconds, of a provider that has just been silent twice in a row: a dead one
 * costs up to 30 seconds at each request, and one screen sends dozens. Then a single request goes to see.
 * <p>
 * The PC's rules and numbers (libs/shared/host-health, {@code host-connectivity-guard.ts}, which gives the
 * reason of each); {@link HostGuardTest} plays its cases. Two are the phone's own: on another network every
 * address is asked afresh (silent over the Wi-Fi is not silent over the 4G), and a silence of ten minutes
 * ago is forgotten, so that a phone taken up in the morning does not hold a whole screen back.
 * <p>
 * An address is an origin: scheme, host and port. Requests are served several at once: all is locked.
 */
class HostGuard {
    private static final int SILENCES = 2;
    private static final long SHUT_MS = 30_000;
    /** Two silences further apart are not in a row; two requests of 30 seconds each must fit. */
    private static final long IN_A_ROW_MS = 120_000;
    private static final long FORGOTTEN_MS = 600_000;
    private static final int MAX_ADDRESSES = 256;

    /** A request let through, to be given back with how it went. */
    static final class Pass {
        private final String address;
        private final int epoch;
        /** Its rank among the requests let through; 0 when it is only watched. */
        private final long rank;
        /** Which look at a shut address it is; 0 for an ordinary request. */
        private final long look;
        private boolean connected;

        Pass(String address, int epoch, long rank, long look) {
            this.address = address;
            this.epoch = epoch;
            this.rank = rank;
            this.look = look;
        }
    }

    private static final class Host {
        int silences;
        long lastSilenceAt;
        /** The last request let through, to any address, when that silence was counted. */
        long lastSilenceRank;
        boolean shut;
        long shutAt;
        boolean looking;
        long looks;
        /** Grows each time all is forgotten: what was sent before no longer counts. */
        int epoch;
    }

    private final Map<String, Host> hosts = new LinkedHashMap<String, Host>() {
        private static final long serialVersionUID = 1L;

        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Host> eldest) {
            return size() > MAX_ADDRESSES;
        }
    };
    private long ranks;
    private String network;

    /** The time of day, the only clock that also runs while the phone sleeps. */
    long now() {
        return System.currentTimeMillis();
    }

    /** The pass of a request to {@code address} over {@code network}, or null: it must not be sent. */
    synchronized Pass enter(String address, String network) {
        if (!network.equals(this.network)) {
            this.network = network;
            for (Host host : hosts.values()) forget(host);
        }
        Host host = known(address);
        if (host.shut && !host.looking) {
            long since = now() - host.shutAt;
            // The time of day can also be set back.
            if (since < 0 || since > FORGOTTEN_MS) forget(host);
            else if (since < SHUT_MS) return null;
        }
        if (host.looking) return null;
        if (host.shut) {
            host.looking = true;
            host.looks++;
        }
        return new Pass(address, host.epoch, ++ranks, host.shut ? host.looks : 0);
    }

    /** The pass of a request always sent and whose silence proves nothing: only its answer counts. */
    synchronized Pass watch(String address) {
        Host host = hosts.get(address);
        return new Pass(address, host == null ? 0 : host.epoch, 0, 0);
    }

    /** Said at once: a slow provider is not a dead one. A shut address stays so until it answers. */
    synchronized void connected(Pass pass) {
        pass.connected = true;
        Host host = hosts.get(pass.address);
        if (host != null) host.silences = 0;
    }

    /** Whatever it answered, it is there. */
    synchronized void answered(Pass pass) {
        Host host = hosts.get(pass.address);
        if (host == null) return;
        host.silences = 0;
        host.shut = false;
        host.looking = false;
    }

    /** No connection was let in. */
    synchronized void silent(Pass pass) {
        Host host = hosts.get(pass.address);
        if (host == null || pass.rank == 0 || pass.connected || pass.epoch != host.epoch) return;
        long now = now();
        boolean looked = isLooking(host, pass);
        if (looked) host.looking = false;
        if (now - host.lastSilenceAt > IN_A_ROW_MS) host.silences = 0;
        // Sent together, silent together: that is one silence.
        boolean counted = host.silences == 0 || pass.rank > host.lastSilenceRank;
        if (counted) {
            host.silences++;
            host.lastSilenceAt = now;
            host.lastSilenceRank = ranks;
        }
        if (looked || (counted && host.silences >= SILENCES)) {
            host.shut = true;
            host.shutAt = now;
        }
    }

    /** Always said last, however the request ended: the next one may go and see in its place. */
    synchronized void over(Pass pass) {
        Host host = hosts.get(pass.address);
        if (host != null && isLooking(host, pass)) host.looking = false;
    }

    /** Someone asks for a real try, or the address may now lead elsewhere. */
    synchronized void reset(String address) {
        forget(known(address));
    }

    private Host known(String address) {
        Host host = hosts.get(address);
        if (host == null) {
            host = new Host();
            hosts.put(address, host);
        }
        return host;
    }

    private static void forget(Host host) {
        host.silences = 0;
        host.shut = false;
        host.looking = false;
        host.epoch++;
    }

    private static boolean isLooking(Host host, Pass pass) {
        return host.looking && pass.look != 0 && pass.look == host.looks && pass.epoch == host.epoch;
    }
}
