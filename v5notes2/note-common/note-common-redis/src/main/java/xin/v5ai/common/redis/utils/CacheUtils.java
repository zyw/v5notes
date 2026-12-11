package xin.v5ai.common.redis.utils;

import lombok.AccessLevel;
import lombok.NoArgsConstructor;
import xin.v5ai.common.core.utils.SpringUtils;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;

/**
 * 缓存操作工具类
 *
 * @author Michelle.Chung
 */
@NoArgsConstructor(access = AccessLevel.PRIVATE)
@SuppressWarnings(value = {"unchecked"})
public class CacheUtils {

    /**
     * 获取缓存值
     *
     * @param cacheNames 缓存组名称
     * @param key        缓存key
     * @return 缓存值
     */
    public static <T> T get(String cacheNames, Object key) {
        Cache cache = getRequiredCache(cacheNames);
        if (cache == null) {
            return null;
        }
        Cache.ValueWrapper wrapper = cache.get(key);
        return wrapper != null ? (T) wrapper.get() : null;
    }

    /**
     * 保存缓存值
     *
     * @param cacheNames 缓存组名称
     * @param key        缓存key
     * @param value      缓存值
     */
    public static void put(String cacheNames, Object key, Object value) {
        Cache cache = getRequiredCache(cacheNames);
        if (cache == null) {
            return;
        }
        cache.put(key, value);
    }

    /**
     * 删除缓存值
     *
     * @param cacheNames 缓存组名称
     * @param key        缓存key
     */
    public static void evict(String cacheNames, Object key) {
        Cache cache = getRequiredCache(cacheNames);
        if (cache == null) {
            return;
        }
        cache.evict(key);
    }

    /**
     * 清空缓存值
     *
     * @param cacheNames 缓存组名称
     */
    public static void clear(String cacheNames) {
        Cache cache = getRequiredCache(cacheNames);
        if (cache == null) {
            return;
        }
        cache.clear();
    }

    /**
     * 获取必需存在的缓存实例。
     *
     * @param cacheNames 缓存组名称
     * @return 缓存实例；无 Spring 容器（单元测试 / 极早启动阶段）时返回 null，调用方静默跳过
     */
    private static Cache getRequiredCache(String cacheNames) {
        CacheManager cacheManager = CacheManagerHolder.CACHE_MANAGER;
        if (cacheManager == null) {
            return null;
        }
        Cache cache = cacheManager.getCache(cacheNames);
        if (cache == null) {
            throw new IllegalArgumentException("Cache '" + cacheNames + "' does not exist.");
        }
        return cache;
    }

    /**
     * 延迟持有 Spring Cache 管理器；容器未就绪时保持 null，避免静态初始化炸掉整个类。
     */
    private static class CacheManagerHolder {
        /**
         * Spring Cache 管理器。
         */
        private static final CacheManager CACHE_MANAGER = resolveCacheManager();

        private static CacheManager resolveCacheManager() {
            try {
                return SpringUtils.getBean(CacheManager.class);
            } catch (Exception e) {
                return null;
            }
        }
    }

}
