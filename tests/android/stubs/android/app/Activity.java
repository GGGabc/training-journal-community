package android.app;

import android.content.*;
import android.content.res.AssetManager;

public class Activity extends Context {
    public Intent request;
    public int code;
    public ContentResolver resolver = new ContentResolver();
    public ContentResolver getContentResolver() { return resolver; }
    public AssetManager getAssets() { return new AssetManager(); }
    public Context getApplicationContext() { return this; }
    public void startActivityForResult(Intent intent, int number) { request = intent; code = number; }
    protected void onActivityResult(int request, int result, Intent data) {}
}
