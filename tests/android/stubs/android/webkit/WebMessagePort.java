package android.webkit;

public class WebMessagePort {
    public static abstract class WebMessageCallback {
        public abstract void onMessage(WebMessagePort src, WebMessage msg);
    }
    private WebMessageCallback listener;
    public int requests;
    public boolean closed;
    public void setWebMessageCallback(WebMessageCallback cb) { listener = cb; }
    public void postMessage(WebMessage msg) { assert "next".equals(msg.getData()); requests++; }
    public void close() { closed = true; }
    public void send(String text) { listener.onMessage(this, new WebMessage(text)); }
}
