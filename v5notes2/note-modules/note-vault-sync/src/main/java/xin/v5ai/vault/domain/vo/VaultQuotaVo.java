package xin.v5ai.vault.domain.vo;

import lombok.Data;
import xin.v5ai.vault.service.model.VaultAssetCapability;

@Data
public class VaultQuotaVo {

    /** Always true once Phase 4 API is live. */
    private boolean available = true;

    /** False for unrestricted accounts (e.g. admin-added users without a custom quota override). */
    private boolean limited = true;

    private long usedBytes;

    private long quotaBytes;

    /** Max cloud vaults per user (0 means unlimited). */
    private int vaultLimit;

    /** Current number of active cloud vaults owned by the user. */
    private int vaultUsed;

    /** Max cloud notes per user (0 means unlimited). */
    private int noteLimit;

    /** Current number of active cloud notes owned by the user. */
    private int noteUsed;

    /** Legacy replica limit; always 0 (unlimited) under the vault-count quota model. */
    private int replicaLimit;

    private int replicaUsed;

    /** Distinct machines behind those replicas; informational. */
    private int deviceUsed;

    private String planName;

    /** When true, push is rejected but pull remains allowed. */
    private boolean overQuota;

    private long maxFileBytes;

    /** Attachment transport capability (design §5.3); null when asset storage is unconfigured. */
    private VaultAssetCapability assetStorage;
}
