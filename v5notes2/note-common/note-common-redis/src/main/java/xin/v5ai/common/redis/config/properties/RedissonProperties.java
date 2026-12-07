package xin.v5ai.common.redis.config.properties;

import lombok.Data;
import lombok.NoArgsConstructor;
import org.redisson.config.ReadMode;
import org.redisson.config.SubscriptionMode;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Redisson 配置属性
 *
 * @author Lion Li
 */
@Data
@ConfigurationProperties(prefix = "redisson")
public class RedissonProperties {

    /**
     * redis缓存key前缀
     */
    private String keyPrefix;

    /**
     * 线程池数量,默认值 = 当前处理核数量 * 2
     */
    private int threads = Runtime.getRuntime().availableProcessors() * 2;

    /**
     * Netty线程池数量,默认值 = 当前处理核数量 * 2
     */
    private int nettyThreads = Runtime.getRuntime().availableProcessors() * 2;

    /**
     * 是否开启 TCP KeepAlive 保活探测，避免空闲连接变成半开死连接
     */
    private boolean tcpKeepAlive = true;

    /**
     * 单机服务配置
     */
    private SingleServerConfig singleServerConfig;

    /**
     * 集群服务配置
     */
    private ClusterServersConfig clusterServersConfig;

    /**
     * Redisson 单机服务配置。
     */
    @Data
    @NoArgsConstructor
    public static class SingleServerConfig {

        /**
         * 客户端名称
         */
        private String clientName;

        /**
         * 最小空闲连接数
         */
        private int connectionMinimumIdleSize;

        /**
         * 连接池大小
         */
        private int connectionPoolSize;

        /**
         * 连接空闲超时，单位：毫秒
         */
        private int idleConnectionTimeout;

        /**
         * 建立连接超时，单位：毫秒
         */
        private int connectTimeout = 10000;

        /**
         * 命令等待超时，单位：毫秒
         */
        private int timeout;

        /**
         * 连接心跳检测间隔，单位：毫秒（0 表示禁用）
         */
        private int pingConnectionInterval = 15000;

        /**
         * 命令重试次数
         */
        private int retryAttempts = 4;

        /**
         * 发布和订阅连接池大小
         */
        private int subscriptionConnectionPoolSize;

    }

    /**
     * Redisson 集群服务配置。
     */
    @Data
    @NoArgsConstructor
    public static class ClusterServersConfig {

        /**
         * 客户端名称
         */
        private String clientName;

        /**
         * master最小空闲连接数
         */
        private int masterConnectionMinimumIdleSize;

        /**
         * master连接池大小
         */
        private int masterConnectionPoolSize;

        /**
         * slave最小空闲连接数
         */
        private int slaveConnectionMinimumIdleSize;

        /**
         * slave连接池大小
         */
        private int slaveConnectionPoolSize;

        /**
         * 连接空闲超时，单位：毫秒
         */
        private int idleConnectionTimeout;

        /**
         * 建立连接超时，单位：毫秒
         */
        private int connectTimeout = 10000;

        /**
         * 命令等待超时，单位：毫秒
         */
        private int timeout;

        /**
         * 连接心跳检测间隔，单位：毫秒（0 表示禁用）
         */
        private int pingConnectionInterval = 15000;

        /**
         * 命令重试次数
         */
        private int retryAttempts = 4;

        /**
         * 发布和订阅连接池大小
         */
        private int subscriptionConnectionPoolSize;

        /**
         * 读取模式
         */
        private ReadMode readMode;

        /**
         * 订阅模式
         */
        private SubscriptionMode subscriptionMode;

    }

}
