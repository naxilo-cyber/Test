package app.sololevelling.runner;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

/** One request to Strava at a time. Nothing here can reach any other host, whatever the page asks for. */
final class Http {
    static final int MOST_BYTES = 16 * 1024 * 1024;
    private static final int TIMEOUT_MS = 20_000, MOST_REDIRECTS = 3;

    /** Opens connections. The tests put a server on this computer behind it. */
    interface Opener {
        HttpURLConnection open(URL url) throws IOException;
    }

    /** What came back. Status 0 means no answer, and then `error` is host, timeout or network. */
    static final class Answer {
        final int status;
        final Map<String, String> headers;
        final String body, error;

        Answer(int status, Map<String, String> headers, String body, String error) {
            this.status = status;
            this.headers = headers;
            this.body = body;
            this.error = error;
        }

        static Answer none(String error) {
            return new Answer(0, Collections.<String, String>emptyMap(), "", error);
        }
    }

    private final Opener opener;

    Http(Opener opener) {
        this.opener = opener;
    }

    /** Strava's own https addresses, and only those. */
    static boolean allowed(URL url) {
        String host = url.getHost().toLowerCase(Locale.ROOT);
        return url.getProtocol().equals("https") && url.getPort() == -1 && url.getUserInfo() == null
                && (host.equals("strava.com") || host.endsWith(".strava.com"));
    }

    static boolean allowed(String url) {
        try {
            return allowed(new URL(url));
        } catch (MalformedURLException e) {
            return false;
        }
    }

    Answer send(String method, String address, Map<String, String> headers, String body) {
        try {
            URL url = new URL(address);
            for (int hop = 0; ; hop++) {
                if (!allowed(url)) return Answer.none("network");
                HttpURLConnection c = opener.open(url);
                try {
                    int status = exchange(c, method, headers, body);
                    String next = c.getHeaderField("Location");
                    boolean sameAgain = status == 307 || status == 308 || (method.equals("GET") && (status == 301 || status == 302 || status == 303));
                    if (sameAgain && next != null && hop < MOST_REDIRECTS) {
                        url = new URL(url, next);
                        continue;
                    }
                    return new Answer(status, lower(c.getHeaderFields()), read(c, status), null);
                } finally {
                    c.disconnect();
                }
            }
        } catch (UnknownHostException e) {
            return Answer.none("host");
        } catch (SocketTimeoutException e) {
            return Answer.none("timeout");
        } catch (IOException | RuntimeException e) {
            return Answer.none("network");
        }
    }

    private static int exchange(HttpURLConnection c, String method, Map<String, String> headers, String body) throws IOException {
        c.setRequestMethod(method);
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(TIMEOUT_MS);
        c.setReadTimeout(TIMEOUT_MS);
        c.setUseCaches(false);
        c.setRequestProperty("User-Agent", "SoloLevelling/1.0 (Android)");
        for (Map.Entry<String, String> h : headers.entrySet()) c.setRequestProperty(h.getKey(), h.getValue());
        if (body != null) {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = c.getOutputStream()) {
                out.write(bytes);
            }
        }
        return c.getResponseCode();
    }

    private static String read(HttpURLConnection c, int status) throws IOException {
        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
        if (in == null) return "";
        try (InputStream from = in) {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] part = new byte[16 * 1024];
            for (int n; (n = from.read(part)) != -1; ) {
                all.write(part, 0, n);
                if (all.size() > MOST_BYTES) throw new IOException("answer too long");
            }
            return new String(all.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static Map<String, String> lower(Map<String, List<String>> fields) {
        Map<String, String> out = new TreeMap<>();
        for (Map.Entry<String, List<String>> f : fields.entrySet()) {
            if (f.getKey() != null && !f.getValue().isEmpty()) out.put(f.getKey().toLowerCase(Locale.ROOT), f.getValue().get(0));
        }
        return out;
    }
}
