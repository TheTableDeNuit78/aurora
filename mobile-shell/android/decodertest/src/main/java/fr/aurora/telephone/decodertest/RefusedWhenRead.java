package fr.aurora.telephone.decodertest;

import android.net.Uri;

import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;

import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * A jump whose connection does not open says so when it is read, not when it is opened. Media3 1.11 only holds on to the
 * place it asks for once the connection has opened: refused before, it asks again from where the film was read before
 * the jump, and plays minutes past the place it tells (androidx/media, issue 3440; corrected after 1.11.0).
 */
@UnstableApi
final class RefusedWhenRead implements DataSource {

    private final DataSource provider;
    private DataSpec asked;
    /** Why it did not open; null: it did. */
    private IOException refusal;

    RefusedWhenRead(DataSource provider) {
        this.provider = provider;
    }

    @Override
    public long open(DataSpec asked) throws IOException {
        this.asked = asked;
        refusal = null;
        try {
            return provider.open(asked);
        } catch (IOException error) {
            // From somewhere in a whole file, up to its end: a jump. A piece of a channel (HLS) never is.
            boolean jump = asked.position != 0 && asked.length == C.LENGTH_UNSET;
            if (!jump) throw error;
            refusal = error;
            return C.LENGTH_UNSET;
        }
    }

    @Override
    public int read(byte[] buffer, int offset, int length) throws IOException {
        if (refusal != null) throw refusal;
        return provider.read(buffer, offset, length);
    }

    @Override
    public Uri getUri() {
        return refusal == null ? provider.getUri() : asked.uri;
    }

    /** Those of a refusal say nothing of the film. */
    @Override
    public Map<String, List<String>> getResponseHeaders() {
        return refusal == null ? provider.getResponseHeaders() : Map.of();
    }

    @Override
    public void addTransferListener(TransferListener listener) {
        provider.addTransferListener(listener);
    }

    @Override
    public void close() throws IOException {
        provider.close();
    }
}
