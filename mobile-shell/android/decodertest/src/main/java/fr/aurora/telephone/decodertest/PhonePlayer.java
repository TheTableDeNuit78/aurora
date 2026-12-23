package fr.aurora.telephone.decodertest;

import android.content.Context;
import android.net.Uri;
import android.net.http.HttpEngine;
import android.os.Looper;
import android.util.SparseArray;
import android.webkit.WebSettings;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.util.TimestampAdjuster;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.HttpEngineDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.text.TextOutput;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import androidx.media3.extractor.ts.PesReader;
import androidx.media3.extractor.ts.TsExtractor;
import androidx.media3.extractor.ts.TsPayloadReader;

import java.util.ArrayList;
import java.util.List;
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
        return create(context, new DefaultLoadErrorHandlingPolicy(), HttpEngineDataSource.DEFAULT_READ_TIMEOUT_MILLIS, asked -> asked);
    }

    /** For the page: it is the one to say that an answer takes too long, and to ask for a film again (4.19). */
    static ExoPlayer film(Context context) {
        return create(context, new OneAsking(), PATIENCE_MS, PhonePlayer::byItsRange);
    }

    private static ExoPlayer create(
        Context context, LoadErrorHandlingPolicy onCut, int patienceMs, ResolvingDataSource.Resolver asking) {
        // The page's own identity, and its own network: a provider that sends from https to http is followed, and a film
        // that is left gives its connection back at once. DefaultHttpDataSource keeps it until its provider speaks again
        // or its patience ends, and the account may allow a single one.
        String page = WebSettings.getDefaultUserAgent(context);
        DataSource.Factory http = () -> new HttpEngineDataSource.Factory(engine(context), Runnable::run)
            .setUserAgent(page)
            .setConnectionTimeoutMs(patienceMs)
            .setResetTimeoutOnRedirects(true)
            .setReadTimeoutMs(patienceMs)
            .createDataSource();
        // ON: the phone's decoders first, ours only for a sound it lacks. PREFER would cost battery for nothing.
        DefaultRenderersFactory renderers = new Renderers(context)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true);
        AudioAttributes film = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();
        return new ExoPlayer.Builder(context, renderers)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(
                context, new ResolvingDataSource.Factory(http, asking)), new Containers())
                .setLoadErrorHandlingPolicy(onCut))
            .setAudioAttributes(film, /* handleAudioFocus= */ true)
            .setHandleAudioBecomingNoisy(true)
            .build();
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
     */
    private static final class OneAsking extends DefaultLoadErrorHandlingPolicy {
        @Override
        public long getRetryDelayMsFor(LoadErrorInfo error) {
            // A whole file says nothing of its track (ProgressiveMediaPeriod.onLoadError); a piece says which.
            boolean whole = error.mediaLoadData.dataType == C.DATA_TYPE_MEDIA && error.mediaLoadData.trackFormat == null;
            return whole ? C.TIME_UNSET : super.getRetryDelayMsFor(error);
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
            int first = out.size();
            super.buildTextRenderers(context, output, outputLooper, extensionRendererMode, out);
            for (int i = first; i < out.size(); i++) out.set(i, new ShiftedLines(out.get(i)));
        }
    }

    /** Every container Media3 opens, Matroska by our extractor, and the pictures of a .ts channel by our reader. */
    private static final class Containers implements ExtractorsFactory {
        private final DefaultExtractorsFactory media3 = new DefaultExtractorsFactory();

        @Override
        public Extractor[] createExtractors() {
            return withOurs(media3.createExtractors());
        }

        @Override
        public Extractor[] createExtractors(Uri uri, Map<String, List<String>> responseHeaders) {
            return withOurs(media3.createExtractors(uri, responseHeaders));
        }

        private static Extractor[] withOurs(Extractor[] extractors) {
            for (int i = 0; i < extractors.length; i++) {
                if (extractors[i] instanceof MatroskaExtractor) extractors[i] = new HoledMatroskaExtractor();
                else if (extractors[i] instanceof TsExtractor) extractors[i] = channel();
            }
            return extractors;
        }

        /** As DefaultExtractorsFactory makes it, but for the pictures. */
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
            return streamType == TsExtractor.TS_STREAM_TYPE_H264 ? new PesReader(new ChannelPictures())
                : media3.createPayloadReader(streamType, esInfo);
        }
    }
}
