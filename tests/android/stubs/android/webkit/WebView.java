package android.webkit;

import android.net.Uri;

public class WebView extends android.view.View {
    public String url, script;
    public WebMessagePort active;
    public String getUrl() { return url; }
    public WebMessagePort[] createWebMessageChannel() {
        active = new WebMessagePort();
        return new WebMessagePort[]{active, new WebMessagePort()};
    }
    public void evaluateJavascript(String js, ValueCallback<String> done) {
        script = js;
        done.onReceiveValue(null);
    }
    public void postWebMessage(WebMessage ticket, Uri target) {
        assert url.startsWith(target.toString() + "/");
    }
}
