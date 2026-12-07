package xin.v5ai.common.redis.handler;

import cn.hutool.http.HttpStatus;
import com.baomidou.lock.exception.LockFailureException;
import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.redisson.client.RedisException;
import xin.v5ai.common.core.domain.R;
import xin.v5ai.common.core.utils.MessageUtils;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * Redis异常处理器
 *
 * @author AprilWind
 */
@Slf4j
@RestControllerAdvice
public class RedisExceptionHandler {

    /**
     * 处理 Lock4j 分布式锁获取失败异常。
     *
     * @param e       异常信息
     * @param request 当前请求
     * @return 统一失败响应
     */
    @ExceptionHandler(LockFailureException.class)
    public R<Void> handleLockFailureException(LockFailureException e, HttpServletRequest request) {
        String requestURI = request.getRequestURI();
        log.error("获取锁失败了'{}',发生Lock4j异常.", requestURI, e);
        return R.fail(HttpStatus.HTTP_UNAVAILABLE, MessageUtils.message("lock.busy"));
    }

    /**
     * 处理 Redisson 连接或命令超时等 Redis 通信异常。
     *
     * @param e       异常信息
     * @param request 当前请求
     * @return 503 服务暂不可用响应
     */
    @ExceptionHandler(RedisException.class)
    public R<Void> handleRedisException(RedisException e, HttpServletRequest request) {
        String requestURI = request.getRequestURI();
        log.error("请求地址'{}',发生Redis通信异常.", requestURI, e);
        return R.fail(HttpStatus.HTTP_UNAVAILABLE, MessageUtils.message("redis.unavailable"));
    }

}
