package xin.v5ai.basics.file.core.client.s3;

import cn.hutool.core.util.StrUtil;
import xin.v5ai.basics.file.core.client.AbstractFileClient;
import xin.v5ai.basics.file.core.client.FileUploadResult;
import xin.v5ai.common.core.exception.ServiceException;
import xin.v5ai.common.oss.client.DefaultOssClientImpl;
import xin.v5ai.common.oss.client.OssClient;
import xin.v5ai.common.oss.config.AccessControlPolicyConfig;
import xin.v5ai.common.oss.config.OssClientConfig;
import xin.v5ai.common.oss.enums.AccessPolicy;
import xin.v5ai.common.oss.exception.S3StorageException;
import xin.v5ai.common.oss.model.PutObjectResult;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.model.NoSuchBucketException;
import software.amazon.awssdk.services.s3.model.S3Exception;

import java.io.ByteArrayOutputStream;
import java.time.Duration;

/**
 * 基于 S3 协议的文件客户端，实现 MinIO、阿里云、腾讯云、七牛云、华为云等云服务。
 *
 * <p>6.1.0 的 common-oss 已重构为 xin.v5ai.common.oss.client.OssClient 异步客户端，
 * 这里按新 API 重建 S3 客户端实现，保持 basics 文件模块的 upload/delete/getContent 语义。</p>
 *
 * @author 芋道源码
 */
public class S3FileClient extends AbstractFileClient<S3FileClientConfig> {

    private OssClient client;

    /**
     * 构造方法
     *
     * @param id     配置ID
     * @param config 配置信息
     */
    public S3FileClient(Long id, S3FileClientConfig config) {
        super(id, config);
    }

    S3FileClient(Long id, S3FileClientConfig config, OssClient client) {
        super(id, config);
        this.client = client;
    }

    @Override
    protected void doInit() {
        String endpoint = resolveEndpoint(config);
        boolean useHttps = resolveUseHttps(config);
        OssClientConfig clientConfig = OssClientConfig.builder()
            .endpoint(endpoint)
            .domain(config.getDomain())
            .accessKey(config.getAccessKey())
            .secretKey(config.getAccessSecret())
            .bucket(config.getBucket())
            .region(buildRegion())
            .useHttps(useHttps)
            .usePathStyleAccess(!isCloudEndpoint(endpoint))
            .accessControlPolicyConfig(resolveAccessControlPolicy(config.getAccessPolicy()))
            .build();
        this.client = new DefaultOssClientImpl("basics-s3-" + getId(), clientConfig);
        this.client.initialize();
    }

    @Override
    public FileUploadResult upload(byte[] content, String path, String type) throws Exception {
        try {
            PutObjectResult result = client.upload(path, content);
            return FileUploadResult.builder()
                .url(result.url())
                .path(path)
                .build();
        } catch (S3StorageException ex) {
            throw translateException(ex);
        }
    }

    @Override
    public void delete(String path) throws Exception {
        try {
            client.delete(path);
        } catch (S3StorageException ex) {
            throw translateException(ex);
        }
    }

    @Override
    public byte[] getContent(String path) throws Exception {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            client.download(path, out);
            return out.toByteArray();
        } catch (S3StorageException ex) {
            throw translateException(ex);
        }
    }

    private RuntimeException translateException(S3StorageException ex) {
        for (Throwable cur = ex; cur != null; cur = cur.getCause() == cur ? null : cur.getCause()) {
            boolean isNoSuchBucket = cur instanceof NoSuchBucketException
                || (cur instanceof S3Exception s3Ex
                    && s3Ex.awsErrorDetails() != null
                    && "NoSuchBucket".equalsIgnoreCase(s3Ex.awsErrorDetails().errorCode()));
            if (isNoSuchBucket) {
                String bucket = config != null ? config.getBucket() : null;
                String message = StrUtil.isNotBlank(bucket)
                    ? "存储桶 [" + bucket + "] 不存在，请先在对象存储服务中创建该存储桶或检查文件存储配置"
                    : "存储桶不存在，请先在对象存储服务中创建该存储桶或检查文件存储配置";
                return new ServiceException(message);
            }
        }
        return ex;
    }

    /**
     * 获取当前访问策略。
     *
     * @return 访问策略
     */
    public AccessPolicy getAccessPolicy() {
        return client.config().accessControlPolicyConfig().accessPolicy();
    }

    /**
     * 生成私有桶的临时访问 URL。
     *
     * @param objectKey 对象键
     * @param second    过期秒数
     * @return 预签名 URL
     */
    public String getPrivateUrl(String objectKey, Integer second) {
        return client.presignGetUrl(objectKey, Duration.ofSeconds(second));
    }

    /**
     * 生成指定存储桶（为空则使用默认桶）的临时下载预签名 URL。
     */
    public String getBucketPresignGetUrl(String bucket, String objectKey, int second) {
        if (StrUtil.isBlank(bucket)) {
            return client.presignGetUrl(objectKey, Duration.ofSeconds(second));
        }
        return client.bucketPresignGetUrl(bucket.trim(), objectKey, Duration.ofSeconds(second));
    }

    /**
     * 生成指定存储桶（为空则使用默认桶）的预签名 PUT 上传 URL。
     */
    public String getBucketPresignPutUrl(String bucket, String objectKey, int second, java.util.Map<String, String> metadata) {
        java.util.Map<String, String> safeMeta = metadata == null ? java.util.Collections.emptyMap() : metadata;
        if (StrUtil.isBlank(bucket)) {
            return client.presignPutUrl(objectKey, Duration.ofSeconds(second), safeMeta);
        }
        return client.bucketPresignPutUrl(bucket.trim(), objectKey, Duration.ofSeconds(second), safeMeta);
    }

    /**
     * 将字节直接写入指定存储桶（为空则使用默认桶）。
     */
    public void uploadToBucket(String bucket, String objectKey, byte[] content) {
        try {
            if (StrUtil.isBlank(bucket)) {
                client.upload(objectKey, content);
            } else {
                client.bucketUpload(bucket.trim(), objectKey, content);
            }
        } catch (S3StorageException ex) {
            throw translateException(ex);
        }
    }

    /**
     * 删除指定存储桶（为空则使用默认桶）中的对象。
     */
    public void deleteFromBucket(String bucket, String objectKey) {
        try {
            if (StrUtil.isBlank(bucket)) {
                client.delete(objectKey);
            } else {
                client.bucketDelete(bucket.trim(), objectKey);
            }
        } catch (S3StorageException ex) {
            throw translateException(ex);
        }
    }

    /**
     * 从指定存储桶（为空则使用默认桶）下载对象到输出流。
     */
    public void downloadFromBucket(String bucket, String objectKey, java.io.OutputStream out) {
        try {
            if (StrUtil.isBlank(bucket)) {
                client.download(objectKey, out);
            } else {
                client.bucketDownload(bucket.trim(), objectKey, out);
            }
        } catch (S3StorageException ex) {
            throw translateException(ex);
        }
    }

    /**
     * 探测对象是否存在并读取其总字节数与 ETag（基于 Range: bytes=0-0，避免拉取完整对象体）。
     */
    public record ObjectStat(boolean exists, long sizeBytes, String eTag) {
    }

    public ObjectStat statObject(String bucket, String objectKey) {
        String targetBucket = StrUtil.isBlank(bucket)
            ? client.config().bucket()
                .filter(StrUtil::isNotBlank)
                .orElseThrow(() -> S3StorageException.form("bucket is not configured."))
            : bucket.trim();
        try {
            var responseBytes = client.doCustomDownload(
                req -> req.bucket(targetBucket).key(objectKey).range("bytes=0-0"),
                software.amazon.awssdk.core.async.AsyncResponseTransformer.toBytes(),
                java.util.Collections.emptyList()
            );
            var resp = responseBytes.response();
            long size = parseTotalSizeFromContentRange(resp.contentRange(), resp.contentLength());
            return new ObjectStat(true, size, resp.eTag());
        } catch (Exception ex) {
            for (Throwable cur = ex; cur != null; cur = cur.getCause() == cur ? null : cur.getCause()) {
                if (cur instanceof software.amazon.awssdk.services.s3.model.NoSuchKeyException) {
                    return new ObjectStat(false, 0L, null);
                }
                if (cur instanceof S3Exception s3Ex) {
                    int status = s3Ex.statusCode();
                    String code = s3Ex.awsErrorDetails() != null ? s3Ex.awsErrorDetails().errorCode() : null;
                    if (status == 404 || "NoSuchKey".equalsIgnoreCase(code)) {
                        return new ObjectStat(false, 0L, null);
                    }
                    if (status == 416 || "InvalidRange".equalsIgnoreCase(code)) {
                        return new ObjectStat(true, 0L, null);
                    }
                }
            }
            if (ex instanceof S3StorageException s3StorageEx) {
                throw translateException(s3StorageEx);
            }
            throw ex;
        }
    }

    private static long parseTotalSizeFromContentRange(String contentRange, Long fallbackLength) {
        if (StrUtil.isNotBlank(contentRange)) {
            int slash = contentRange.lastIndexOf('/');
            if (slash >= 0 && slash + 1 < contentRange.length()) {
                try {
                    return Long.parseLong(contentRange.substring(slash + 1).trim());
                } catch (NumberFormatException ignored) {
                    // fall through
                }
            }
        }
        return fallbackLength == null ? 0L : fallbackLength;
    }

    static boolean resolveUseHttps(S3FileClientConfig config) {
        if (config == null) {
            return false;
        }
        if (StrUtil.isNotBlank(config.getIsHttps())) {
            String value = config.getIsHttps().trim();
            return "Y".equalsIgnoreCase(value) || "true".equalsIgnoreCase(value);
        }
        return StrUtil.startWithIgnoreCase(StrUtil.trim(config.getEndpoint()), "https://");
    }

    static String resolveEndpoint(S3FileClientConfig config) {
        if (config == null || StrUtil.isBlank(config.getEndpoint())) {
            return config == null ? null : config.getEndpoint();
        }
        String raw = config.getEndpoint().trim();
        while (raw.endsWith("/")) {
            raw = raw.substring(0, raw.length() - 1);
        }
        Integer port = config.getPort();
        if (port == null || port <= 0) {
            return raw;
        }
        String scheme = "";
        String remainder = raw;
        if (StrUtil.startWithIgnoreCase(raw, "https://")) {
            scheme = raw.substring(0, "https://".length());
            remainder = raw.substring("https://".length());
        } else if (StrUtil.startWithIgnoreCase(raw, "http://")) {
            scheme = raw.substring(0, "http://".length());
            remainder = raw.substring("http://".length());
        }
        int slashIdx = remainder.indexOf('/');
        String authority = slashIdx >= 0 ? remainder.substring(0, slashIdx) : remainder;
        String path = slashIdx >= 0 ? remainder.substring(slashIdx) : "";
        if (hasExplicitPort(authority)) {
            return raw;
        }
        return scheme + authority + ":" + port + path;
    }

    private static boolean hasExplicitPort(String authority) {
        if (StrUtil.isBlank(authority)) {
            return false;
        }
        if (authority.startsWith("[")) {
            int closeBracket = authority.indexOf(']');
            return closeBracket >= 0 && authority.indexOf(':', closeBracket) > 0;
        }
        return authority.indexOf(':') > 0;
    }

    private static boolean isCloudEndpoint(String endpoint) {
        return StrUtil.containsAny(endpoint, S3FileClientConfig.ENDPOINT_ALIYUN,
            S3FileClientConfig.ENDPOINT_TENCENT, S3FileClientConfig.ENDPOINT_QINIU);
    }

    private Region buildRegion() {
        String endpoint = config.getEndpoint();
        if (endpoint != null && endpoint.contains(S3FileClientConfig.ENDPOINT_ALIYUN)) {
            String region = StrUtil.subBefore(endpoint, ".", false).replaceAll("-internal", "").replaceAll("https://", "");
            return Region.of(region);
        }
        if (endpoint != null && endpoint.contains(S3FileClientConfig.ENDPOINT_TENCENT)) {
            String region = StrUtil.subAfter(endpoint, "cos.", false).replaceAll("." + S3FileClientConfig.ENDPOINT_TENCENT, "");
            return Region.of(region);
        }
        return Region.US_EAST_1;
    }

    private static AccessControlPolicyConfig resolveAccessControlPolicy(String accessPolicy) {
        if (StrUtil.isBlank(accessPolicy)) {
            return AccessControlPolicyConfig.DEFAULT;
        }
        return AccessControlPolicyConfig.builder()
            .enabled(true)
            .accessPolicy(AccessPolicy.formType(accessPolicy))
            .build();
    }
}
