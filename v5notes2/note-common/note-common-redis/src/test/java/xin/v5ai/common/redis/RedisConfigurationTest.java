package xin.v5ai.common.redis;

import cn.hutool.extra.spring.SpringUtil;
import cn.hutool.http.HttpStatus;
import com.baomidou.lock.exception.LockFailureException;
import xin.v5ai.common.core.domain.R;
import xin.v5ai.common.redis.aspectj.RateLimiterAspect;
import xin.v5ai.common.redis.aspectj.RepeatSubmitAspect;
import xin.v5ai.common.redis.config.CacheConfig;
import xin.v5ai.common.redis.config.IdempotentConfig;
import xin.v5ai.common.redis.config.RateLimiterConfig;
import xin.v5ai.common.redis.handler.RedisExceptionHandler;
import xin.v5ai.common.redis.manager.PlusSpringCacheManager;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.redisson.client.RedisTimeoutException;
import org.redisson.config.Config;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.context.support.StaticApplicationContext;
import org.springframework.cache.CacheManager;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;
import xin.v5ai.common.redis.config.RedisConfig;
import xin.v5ai.common.redis.config.properties.RedissonProperties;

import java.util.Locale;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

@DisplayName("common-redis 配置与异常单元测试")
class RedisConfigurationTest {

    @BeforeAll
    static void initializeMessages() {
        StaticApplicationContext context = new StaticApplicationContext();
        LocaleContextHolder.setLocale(Locale.getDefault());
        context.getStaticMessageSource().addMessage("lock.busy", Locale.getDefault(), "业务处理中，请稍后再试...");
        context.getStaticMessageSource().addMessage("redis.unavailable", Locale.getDefault(), "缓存服务暂不可用，请稍后再试...");
        context.refresh();
        new SpringUtil().setApplicationContext(context);
    }

    /**
     * 验证缓存配置创建可用的 Caffeine 实例和项目自定义缓存管理器。
     */
    @Test
    @DisplayName("创建缓存基础组件")
    void shouldCreateCacheInfrastructureBeans() {
        CacheConfig configuration = new CacheConfig();
        com.github.benmanes.caffeine.cache.Cache<Object, Object> caffeine = configuration.caffeine();
        CacheManager manager = configuration.cacheManager(caffeine);

        caffeine.put("key", "value");
        assertEquals("value", caffeine.getIfPresent("key"));
        assertInstanceOf(PlusSpringCacheManager.class, manager);
    }

    /**
     * 验证幂等和限流自动配置能够独立创建对应切面 Bean。
     */
    @Test
    @DisplayName("创建幂等与限流切面")
    void shouldCreateIdempotentAndRateLimiterAspects() {
        RepeatSubmitAspect repeatSubmitAspect = new IdempotentConfig().repeatSubmitAspect();
        RateLimiterAspect rateLimiterAspect = new RateLimiterConfig().rateLimiterAspect();

        assertNotNull(repeatSubmitAspect);
        assertNotNull(rateLimiterAspect);
    }

    /**
     * 验证分布式锁获取失败会转换为服务不可用业务响应。
     */
    @Test
    @DisplayName("转换分布式锁异常")
    void shouldConvertLockFailureToUnavailableResponse() {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/orders/submit");

        R<Void> response = new RedisExceptionHandler()
            .handleLockFailureException(mock(LockFailureException.class), request);

        assertEquals(HttpStatus.HTTP_UNAVAILABLE, response.getCode());
        assertEquals("业务处理中，请稍后再试...", response.getMsg());
    }

    /**
     * 验证 Redisson 通信超时等异常会转换为 503 服务不可用响应而非 500 未知异常。
     */
    @Test
    @DisplayName("转换 Redis 通信异常")
    void shouldConvertRedisExceptionToUnavailableResponse() {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/vault/v1/quota");

        R<Void> response = new RedisExceptionHandler()
            .handleRedisException(new RedisTimeoutException("Unable to acquire connection!"), request);

        assertEquals(HttpStatus.HTTP_UNAVAILABLE, response.getCode());
        assertEquals("缓存服务暂不可用，请稍后再试...", response.getMsg());
    }

    /**
     * 验证 Redisson 定制器正确应用保活、心跳检测、连接超时和重试参数。
     */
    @Test
    @DisplayName("应用 Redisson 单机保活与心跳配置")
    void shouldApplyRedissonKeepAliveAndPingSettings() {
        RedissonProperties properties = new RedissonProperties();
        properties.setThreads(4);
        properties.setNettyThreads(8);
        properties.setTcpKeepAlive(true);

        RedissonProperties.SingleServerConfig single = new RedissonProperties.SingleServerConfig();
        single.setClientName("V5Notes2");
        single.setConnectionMinimumIdleSize(16);
        single.setConnectionPoolSize(64);
        single.setIdleConnectionTimeout(30000);
        single.setConnectTimeout(10000);
        single.setTimeout(5000);
        single.setPingConnectionInterval(15000);
        single.setRetryAttempts(4);
        single.setSubscriptionConnectionPoolSize(50);
        properties.setSingleServerConfig(single);

        RedisConfig redisConfig = new RedisConfig();
        ReflectionTestUtils.setField(redisConfig, "redissonProperties", properties);

        Config config = new Config();
        redisConfig.redissonCustomizer().customize(config);

        assertTrue(config.isTcpKeepAlive());
        assertEquals(16, config.useSingleServer().getConnectionMinimumIdleSize());
        assertEquals(64, config.useSingleServer().getConnectionPoolSize());
        assertEquals(30000, config.useSingleServer().getIdleConnectionTimeout());
        assertEquals(10000, config.useSingleServer().getConnectTimeout());
        assertEquals(5000, config.useSingleServer().getTimeout());
        assertEquals(15000, config.useSingleServer().getPingConnectionInterval());
        assertEquals(4, config.useSingleServer().getRetryAttempts());
    }
}
