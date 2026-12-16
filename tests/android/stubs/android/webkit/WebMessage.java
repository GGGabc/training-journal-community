package android.webkit;

public class WebMessage {
    private final String value;
    public WebMessage(String text) { value = text; }
    public WebMessage(String text, WebMessagePort[] ports) { value = text; }
    public String getData() { return value; }
}
