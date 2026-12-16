package android.content;

import android.net.Uri;

public class Intent {
    public String action, type, title, category;
    public Uri result;
    public Intent(String action) { this.action = action; }
    public Intent addCategory(String category) { this.category = category; return this; }
    public Intent setType(String type) { this.type = type; return this; }
    public Intent putExtra(String key, String value) { title = value; return this; }
    public Uri getData() { return result; }
}
