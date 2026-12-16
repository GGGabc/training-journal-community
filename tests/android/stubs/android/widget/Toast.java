package android.widget;

import android.content.Context;

public class Toast {
    public static volatile String last;
    public static Toast makeText(Context context, CharSequence msg, int length) {
        last = msg.toString();
        return new Toast();
    }
    public void show() {}
}
