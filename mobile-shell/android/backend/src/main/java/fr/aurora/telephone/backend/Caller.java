package fr.aurora.telephone.backend;

import java.io.IOException;
import java.io.InputStream;
import java.net.Socket;
import java.net.SocketTimeoutException;

/**
 * Who waits for an answer, at the other end of a connection. A page that gives up closes it, and nothing
 * tells the server while it reads the provider: a whole catalogue would still come, on his data plan, and
 * hold its share of the memory while the next one arrives.
 */
public class Caller {
    static final Caller STAYS = new Caller(null, null);

    private final Socket socket;
    private final InputStream in;
    private final long everyNs;
    private long lookedAt = System.nanoTime();
    private boolean gone;

    /** {@code in} reads {@code socket}, and can take a byte back. */
    public Caller(Socket socket, InputStream in) {
        this(socket, in, 250);
    }

    Caller(Socket socket, InputStream in, long everyMs) {
        this.socket = socket;
        this.in = in;
        this.everyNs = everyMs * 1_000_000;
    }

    /** To be asked at each piece of an answer: a look costs a millisecond, so four a second are enough. */
    boolean left() {
        if (gone || socket == null) return gone;
        long now = System.nanoTime();
        if (now - lookedAt < everyNs) return false;
        lookedAt = now;
        try {
            int patience = socket.getSoTimeout();
            socket.setSoTimeout(1);
            in.mark(1);
            try {
                gone = in.read() == -1;
                // Its next request, sent ahead: not ours to read.
                if (!gone) in.reset();
            } catch (SocketTimeoutException silent) {
                gone = false;
            } finally {
                socket.setSoTimeout(patience);
            }
        } catch (IOException broken) {
            gone = true;
        }
        return gone;
    }
}
