package xin.v5ai.vault.util;

import org.redisson.api.RScoredSortedSet;
import org.redisson.api.RedissonClient;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Sliding-window failure rate limiter for public share/site password unlock attempts.
 * Uses Redis sorted sets when {@link RedissonClient} is available so limits are shared
 * across cluster nodes and survive restarts; falls back to an in-memory map otherwise.
 */
public class VaultUnlockRateLimiter {

    private static final int MAX_ATTEMPTS = 10;
    private static final long WINDOW_MS = 60_000L;
    private static final String REDIS_KEY_PREFIX = "vault:publish:unlock:rl:";

    private final RedissonClient redissonClient;
    private final ConcurrentHashMap<String, Deque<Long>> attempts = new ConcurrentHashMap<>();

    public VaultUnlockRateLimiter() {
        this(null);
    }

    public VaultUnlockRateLimiter(RedissonClient redissonClient) {
        this.redissonClient = redissonClient;
    }

    public boolean isBlocked(String key, long nowMs) {
        if (redissonClient != null) {
            try {
                RScoredSortedSet<String> set = redissonClient.getScoredSortedSet(REDIS_KEY_PREFIX + key);
                set.removeRangeByScore(0, true, nowMs - WINDOW_MS, true);
                return set.size() >= MAX_ATTEMPTS;
            } catch (Exception ignored) {
                // Fall back to local window on transient Redis errors.
            }
        }
        Deque<Long> q = attempts.get(key);
        if (q == null) return false;
        synchronized (q) {
            prune(q, nowMs);
            return q.size() >= MAX_ATTEMPTS;
        }
    }

    public void recordFailure(String key, long nowMs) {
        if (redissonClient != null) {
            try {
                RScoredSortedSet<String> set = redissonClient.getScoredSortedSet(REDIS_KEY_PREFIX + key);
                set.removeRangeByScore(0, true, nowMs - WINDOW_MS, true);
                set.add(nowMs, nowMs + ":" + UUID.randomUUID());
                set.expire(Duration.ofMillis(WINDOW_MS + 10_000L));
                return;
            } catch (Exception ignored) {
                // Fall back to local window on transient Redis errors.
            }
        }
        Deque<Long> q = attempts.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            prune(q, nowMs);
            q.addLast(nowMs);
        }
    }

    public void clear(String key) {
        if (redissonClient != null) {
            try {
                redissonClient.getScoredSortedSet(REDIS_KEY_PREFIX + key).delete();
            } catch (Exception ignored) {
                // Best-effort cleanup.
            }
        }
        attempts.remove(key);
    }

    private static void prune(Deque<Long> q, long nowMs) {
        long cutoff = nowMs - WINDOW_MS;
        while (!q.isEmpty() && q.peekFirst() <= cutoff) {
            q.pollFirst();
        }
    }
}
