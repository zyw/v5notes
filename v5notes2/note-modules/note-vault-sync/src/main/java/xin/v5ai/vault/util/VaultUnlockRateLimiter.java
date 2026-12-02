package xin.v5ai.vault.util;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Sliding-window failure rate limiter for public share/site password unlock attempts.
 */
public class VaultUnlockRateLimiter {

    private static final int MAX_ATTEMPTS = 10;
    private static final long WINDOW_MS = 60_000L;

    private final ConcurrentHashMap<String, Deque<Long>> attempts = new ConcurrentHashMap<>();

    public boolean isBlocked(String key, long nowMs) {
        Deque<Long> q = attempts.get(key);
        if (q == null) return false;
        synchronized (q) {
            prune(q, nowMs);
            return q.size() >= MAX_ATTEMPTS;
        }
    }

    public void recordFailure(String key, long nowMs) {
        Deque<Long> q = attempts.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            prune(q, nowMs);
            q.addLast(nowMs);
        }
    }

    public void clear(String key) {
        attempts.remove(key);
    }

    private static void prune(Deque<Long> q, long nowMs) {
        long cutoff = nowMs - WINDOW_MS;
        while (!q.isEmpty() && q.peekFirst() <= cutoff) {
            q.pollFirst();
        }
    }
}
