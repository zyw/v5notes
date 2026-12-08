package xin.v5ai.vault.domain.bo.admin;

import lombok.Data;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 管理端独立编辑扩展包内文件请求（main.js、manifest.json 等）。
 */
@Data
public class VaultCatalogFilesBo {

    private Map<String, String> files = new LinkedHashMap<>();
}
