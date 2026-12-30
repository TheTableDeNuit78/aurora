package fr.aurora.telephone.decodertest;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.net.http.HttpEngine;
import android.net.http.NetworkException;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.SparseArray;
import android.webkit.WebSettings;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.TimestampAdjuster;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.datasource.HttpEngineDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.datasource.TransferListener;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.drm.DefaultDrmSessionManager;
import androidx.media3.exoplayer.drm.DrmSessionManager;
import androidx.media3.exoplayer.drm.FrameworkMediaDrm;
import androidx.media3.exoplayer.drm.LocalMediaDrmCallback;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.text.TextOutput;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;
import androidx.media3.extractor.ts.AdtsReader;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import androidx.media3.extractor.ts.MpegAudioReader;
import androidx.media3.extractor.ts.PesReader;
import androidx.media3.extractor.ts.TsExtractor;
import androidx.media3.extractor.ts.TsPayloadReader;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Media3, set for what an IPTV provider sends. */
@UnstableApi
final class PhonePlayer {

    /** Longer than the page waits before it says so itself. */
    private static final int PATIENCE_MS = 30_000;
    /** One for the whole app, as Android asks. */
    private static HttpEngine engine;

    private PhonePlayer() {
    }

    /** For the trial: Media3 asks again for what was cut, as it does by itself. */
    static ExoPlayer create(Context context) {
        return create(
            context, new DefaultLoadErrorHandlingPolicy(), HttpEngineDataSource.DEFAULT_READ_TIMEOUT_MILLIS, Map.of(),
            Map.of(), PhonePlayer::byItsRange, null, MediaCodecSelector.DEFAULT);
    }

    /**
     * For the page: it is the one to say that an answer takes too long, and to ask for a film again (4.19). `keptMs`: how
     * long the provider counts a place that was given back. `headers`: what it wants with each request (4.22). `keys`: what
     * opens a protected channel (4.23). `weight` hears what it sends.
     */
    static ExoPlayer film(
        Context context, long keptMs, boolean channel, Map<String, String> headers, Map<String, String> keys,
        MediaCodecSelector decoders, FilmWeight weight) {
        OneAsking asking = new OneAsking(context, keptMs, channel, weight);
        ExoPlayer player = create(context, asking, PATIENCE_MS, headers, keys, asking, asking, decoders);
        player.addListener(asking);
        return player;
    }

    private static ExoPlayer create(
        Context context, LoadErrorHandlingPolicy onCut, int patienceMs, Map<String, String> headers, Map<String, String> keys,
        ResolvingDataSource.Resolver asking, TransferListener heard, MediaCodecSelector decoders) {
        // The page's own identity, and its own network: a provider that sends from https to http is followed, and a film
        // that is left gives its connection back at once. DefaultHttpDataSource keeps it until its provider speaks again
        // or its patience ends, and the account may allow a single one.
        // Said by its provider, another identity takes its place, never sent beside it. All go with each request: a film's
        // pieces and its subtitles, and wherever it is sent on to.
        Map<String, String> others = new HashMap<>(headers);
        String said = others.remove("User-Agent");
        String agent = said == null ? WebSettings.getDefaultUserAgent(context) : said;
        DataSource.Factory http = () -> new RefusedWhenRead(new HttpEngineDataSource.Factory(engine(context), Runnable::run)
            .setUserAgent(agent)
            .setDefaultRequestProperties(others)
            .setConnectionTimeoutMs(patienceMs)
            .setResetTimeoutOnRedirects(true)
            .setReadTimeoutMs(patienceMs)
            .setTransferListener(heard)
            .createDataSource());
        // ON: the phone's decoders first, ours only for a sound it lacks. PREFER would cost battery for nothing.
        DefaultRenderersFactory renderers = new Renderers(context)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true)
            .setMediaCodecSelector(decoders);
        AudioAttributes film = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();
        DefaultMediaSourceFactory sources = new DefaultMediaSourceFactory(new DefaultDataSource.Factory(
            context, new ResolvingDataSource.Factory(http, asking)), new Containers())
            .setLoadErrorHandlingPolicy(onCut);
        if (!keys.isEmpty()) {
            DrmSessionManager opened = openedBy(keys);
            sources.setDrmSessionManagerProvider(item -> opened);
        }
        return new ExoPlayer.Builder(context, renderers)
            .setMediaSourceFactory(sources)
            .setAudioAttributes(film, /* handleAudioFocus= */ true)
            .setHandleAudioBecomingNoisy(true)
            .build();
    }

    /**
     * Android's own ClearKey, which every phone has: it is given its keys as a server would say them (a « JSON Web Key
     * Set », W3C's Encrypted Media Extensions). Never written in a journal, nor in what the page is told.
     */
    private static DrmSessionManager openedBy(Map<String, String> keys) {
        List<String> each = new ArrayList<>();
        for (Map.Entry<String, String> key : keys.entrySet()) {
            String id = base64(key.getKey());
            String value = base64(key.getValue());
            if (id != null && value != null) each.add("{\"kty\":\"oct\",\"kid\":\"" + id + "\",\"k\":\"" + value + "\"}");
        }
        String said = "{\"keys\":[" + String.join(",", each) + "],\"type\":\"temporary\"}";
        return new DefaultDrmSessionManager.Builder()
            .setUuidAndExoMediaDrmProvider(C.CLEARKEY_UUID, FrameworkMediaDrm.DEFAULT_PROVIDER)
            .build(new LocalMediaDrmCallback(said.getBytes(StandardCharsets.UTF_8)));
    }

    /** From the page's hexadecimal; null: it is no key. */
    private static String base64(String key) {
        if (!key.matches("[0-9a-fA-F]{32}")) return null;
        return Base64.encodeToString(HexFormat.of().parseHex(key), Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    /**
     * From its very start, a film is asked for by its range, as the page's own `<video>` does: Android then asks for it as
     * it is. Compressed, it would not say its length: no jump in it; and an « Accept-Encoding » of ours is thrown away.
     */
    private static DataSpec byItsRange(DataSpec asked) {
        boolean whole = asked.position == 0 && asked.length == C.LENGTH_UNSET;
        return whole ? asked.withAdditionalHeaders(Map.of("Range", "bytes=0-")) : asked;
    }

    /** Made when the first film loads, on Media3's thread: the app does not wait for it. */
    private static synchronized HttpEngine engine(Context context) {
        if (engine == null) engine = new HttpEngine.Builder(context.getApplicationContext()).build();
        return engine;
    }

    /**
     * A film is one file on one connection, and the account may allow a single one: cut by the provider, someone else
     * may have it now. Media3 would ask for it three more times by itself; here the page asks first if the place is
     * free (« jamais reprendre la place d’un parent »). A channel in pieces (HLS) asks for its next one anyway: there
     * one that is missed is asked for again.
     *
     * Cut by the phone itself, which leaves its Wi-Fi, the place is still ours, and the account would say « full » of
     * ourselves for minutes: the film asks for its rest by itself, and plays what it holds meanwhile.
     *
     * To open, a film is asked for up to four times in a row: its start, where its places are told, its start again for
     * its sound, then the second he had reached. A slow provider drops one of them (Titanium, 29 Dec 2026): it has sent
     * some of the film just now, so the place is ours, and that one is asked for again, as on the PC, where Chromium does
     * so by itself.
     */
    private static final class OneAsking extends DefaultLoadErrorHandlingPolicy
        implements ResolvingDataSource.Resolver, TransferListener, Player.Listener {
        /** At once, then 1, 2, 3 and 4 s later: ten in all, and the page gives a film twenty to open again (CUT_RESTART_OPENING_MS). */
        private static final int OPENING_RETRIES = 5;
        private static final long NEVER = Long.MIN_VALUE / 2;
        private final ConnectivityManager networks;
        private final long keptMs;
        private final boolean channel;
        private final FilmWeight weight;
        /** The network its connection was opened on; null: there was none. */
        private volatile Network openedOn;
        /** When the provider last sent something of the film. */
        private volatile long heardAt = NEVER;
        /** The phone cut it, and nothing came since: each try that fails is still that cut. */
        private volatile boolean cutByPhone;
        /** It had enough to play, once: from then on, a cut is a cut. */
        private volatile boolean opened;
        /** Dropped by its provider before that. */
        private volatile boolean droppedOpening;

        OneAsking(Context context, long keptMs, boolean channel, FilmWeight weight) {
            networks = context.getApplicationContext().getSystemService(ConnectivityManager.class);
            this.keptMs = keptMs;
            this.channel = channel;
            this.weight = weight;
        }

        @Override
        public DataSpec resolveDataSpec(DataSpec asked) {
            openedOn = networks.getActiveNetwork();
            // A channel has no bytes to count from: it is asked for as the page's own player asks for one (4.24).
            return channel ? asked : byItsRange(asked);
        }

        @Override
        public long getRetryDelayMsFor(LoadErrorInfo error) {
            // A whole file says nothing of its track (ProgressiveMediaPeriod.onLoadError); a piece says which.
            boolean whole = error.mediaLoadData.dataType == C.DATA_TYPE_MEDIA && error.mediaLoadData.trackFormat == null;
            // Cut, a channel only starts again at its present, and in a tunnel nothing is asked: the page sees to it (4.24).
            boolean leftToPage = whole && (channel || !isStillOurs(error.exception) && !isOpening(error.exception));
            return leftToPage ? C.TIME_UNSET : super.getRetryDelayMsFor(error);
        }

        @Override
        public int getMinimumLoadableRetryCount(int dataType) {
            return droppedOpening && !opened ? OPENING_RETRIES : super.getMinimumLoadableRetryCount(dataType);
        }

        private boolean isOpening(Throwable error) {
            // Nothing came of it yet: the account may be somebody else's.
            if (opened || heardAt == NEVER) return false;
            // The provider refuses it, or stays silent: the page says both.
            if (causeOf(error, HttpDataSource.InvalidResponseCodeException.class) != null || isSilence(error)) return false;
            droppedOpening = true;
            return true;
        }

        @Override
        public void onPlaybackStateChanged(int state) {
            if (state == Player.STATE_READY) opened = true;
        }

        private boolean isStillOurs(Throwable error) {
            // In a pause, a cut is only heard once the film reads on: hours later, maybe.
            if (SystemClock.elapsedRealtime() - heardAt >= keptMs) return false;
            // The provider refuses it: it is there, and it is its word.
            if (causeOf(error, HttpDataSource.InvalidResponseCodeException.class) != null) return false;
            cutByPhone = cutByPhone || isPhones(error);
            return cutByPhone;
        }

        private boolean isPhones(Throwable error) {
            Network before = openedOn;
            Network now = networks.getActiveNetwork();
            if (before == null || now == null || networks.getNetworkCapabilities(before) == null) return true;
            NetworkException said = causeOf(error, NetworkException.class);
            if (said != null) {
                int code = said.getErrorCode();
                if (code == NetworkException.ERROR_NETWORK_CHANGED || code == NetworkException.ERROR_INTERNET_DISCONNECTED) return true;
                // Android closes what a network carried before it says that the network is lost. The other end of a
                // connection never causes this one (Linux, tcp_reset: refused, broken or reset).
                String words = said.getMessage();
                if (words != null && words.contains("ERR_CONNECTION_ABORTED")) return true;
            }
            // Silent on a network the phone has left, which may stay there a while.
            return isSilence(error) && !now.equals(before);
        }

        private static boolean isSilence(Throwable error) {
            HttpDataSource.HttpDataSourceException silent = causeOf(error, HttpDataSource.HttpDataSourceException.class);
            return silent != null && silent.reason == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT;
        }

        private static <T extends Throwable> T causeOf(Throwable error, Class<T> kind) {
            for (Throwable cause = error; cause != null; cause = cause.getCause()) {
                if (kind.isInstance(cause)) return kind.cast(cause);
            }
            return null;
        }

        @Override
        public void onTransferInitializing(DataSource source, DataSpec asked, boolean isNetwork) {
        }

        @Override
        public void onTransferStart(DataSource source, DataSpec asked, boolean isNetwork) {
            weight.opened(source.getResponseHeaders());
        }

        @Override
        public void onBytesTransferred(DataSource source, DataSpec asked, boolean isNetwork, int bytes) {
            heardAt = SystemClock.elapsedRealtime();
            cutByPhone = false;
            weight.came(bytes);
        }

        @Override
        public void onTransferEnd(DataSource source, DataSpec asked, boolean isNetwork) {
        }
    }

    /** Media3's own, but for the subtitles: the page may ask for them later or sooner. */
    private static final class Renderers extends DefaultRenderersFactory {
        Renderers(Context context) {
            super(context);
        }

        @Override
        protected void buildTextRenderers(
            Context context, TextOutput output, Looper outputLooper, int extensionRendererMode, ArrayList<Renderer> out) {
            // First: it takes what Media3 already read out of the film, and leaves the rest to Media3's own.
            out.add(new FilmLines(output, outputLooper));
            super.buildTextRenderers(context, output, outputLooper, extensionRendererMode, out);
        }
    }

    /** Every container Media3 opens, Matroska by our extractor, the pictures and the sound of a .ts channel by our readers. */
    private static final class Containers implements ExtractorsFactory {
        private final DefaultExtractorsFactory media3 = new DefaultExtractorsFactory();

        @Override
        public Extractor[] createExtractors() {
            return withOurs(media3.createExtractors(), /* sendsParts= */ true);
        }

        @Override
        public Extractor[] createExtractors(Uri uri, Map<String, List<String>> responseHeaders) {
            return withOurs(media3.createExtractors(uri, responseHeaders), sendsParts(responseHeaders));
        }

        private static Extractor[] withOurs(Extractor[] extractors, boolean sendsParts) {
            // Where a film's places are told is at its end: a jump.
            int places = sendsParts ? 0 : MatroskaExtractor.FLAG_DISABLE_SEEK_FOR_CUES;
            for (int i = 0; i < extractors.length; i++) {
                if (extractors[i] instanceof MatroskaExtractor) extractors[i] = new HoledMatroskaExtractor(places);
                else if (extractors[i] instanceof TsExtractor) extractors[i] = channel();
                if (!sendsParts) extractors[i] = new WholeFilmExtractor(extractors[i]);
            }
            return extractors;
        }

        /** Its provider sends a film from where it is asked. The page's own player judges it by the same two words. */
        private static boolean sendsParts(Map<String, List<String>> headers) {
            // No answer at all: a file of the phone.
            if (headers.isEmpty()) return true;
            for (Map.Entry<String, List<String>> header : headers.entrySet()) {
                if ("Content-Range".equalsIgnoreCase(header.getKey())) return true;
                boolean says = "Accept-Ranges".equalsIgnoreCase(header.getKey());
                if (says && header.getValue().toString().toLowerCase(Locale.ROOT).contains("bytes")) return true;
            }
            return false;
        }

        /** As DefaultExtractorsFactory makes it, but for the pictures and the sound. */
        private static Extractor channel() {
            return new TsExtractor(TsExtractor.MODE_SINGLE_PMT, /* extractorFlags= */ 0, new DefaultSubtitleParserFactory(),
                new TimestampAdjuster(0), new Channel(), TsExtractor.DEFAULT_TIMESTAMP_SEARCH_BYTES);
        }
    }

    private static final class Channel implements TsPayloadReader.Factory {
        private final DefaultTsPayloadReaderFactory media3 = new DefaultTsPayloadReaderFactory();

        @Override
        public SparseArray<TsPayloadReader> createInitialPayloadReaders() {
            return media3.createInitialPayloadReaders();
        }

        @Override
        public TsPayloadReader createPayloadReader(int streamType, TsPayloadReader.EsInfo esInfo) {
            switch (streamType) {
                case TsExtractor.TS_STREAM_TYPE_H264:
                    return new PesReader(new ChannelPictures());
                case TsExtractor.TS_STREAM_TYPE_AAC_ADTS:
                    return new PesReader(ChannelSound.aac(() -> new AdtsReader(
                        /* exposeId3= */ false, esInfo.language, esInfo.getRoleFlags(), MimeTypes.VIDEO_MP2T)));
                case TsExtractor.TS_STREAM_TYPE_MPA:
                case TsExtractor.TS_STREAM_TYPE_MPA_LSF:
                    return new PesReader(ChannelSound.mpeg(() -> new MpegAudioReader(
                        esInfo.language, esInfo.getRoleFlags(), MimeTypes.VIDEO_MP2T)));
                default:
                    return media3.createPayloadReader(streamType, esInfo);
            }
        }
    }
}
