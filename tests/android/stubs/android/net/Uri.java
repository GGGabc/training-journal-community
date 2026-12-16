package android.net;

import java.net.URI;

public class Uri {
    private final URI value;
    public static Uri parse(String url) { return new Uri(url); }
    private Uri(String url) { value = URI.create(url); }
    public String getEncodedPath() { return value.getRawPath(); }
    public String getEncodedQuery() { return value.getRawQuery(); }
    public String getEncodedFragment() { return value.getRawFragment(); }
    public String getFragment() { return value.getFragment(); }
    public String getScheme() { return value.getScheme(); }
    public String toString() { return value.toString(); }
}
