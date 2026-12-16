package android.os;

public class Handler {
    public static Runnable timer;
    public Handler(Looper looper) {}
    public void removeCallbacks(Runnable task) { if (timer == task) timer = null; }
    public boolean postDelayed(Runnable task, long delay) { timer = task; return true; }
    public boolean post(Runnable task) { task.run(); return true; }
}
