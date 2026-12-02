package xin.v5ai.vault.domain.vo;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
public class VaultPublishStatsVo {

    private Long totalViews;

    private Long todayViews;

    private Long last7DaysViews;

    private List<DailyPoint> daily;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class DailyPoint {
        private String date;
        private Long views;
    }
}
