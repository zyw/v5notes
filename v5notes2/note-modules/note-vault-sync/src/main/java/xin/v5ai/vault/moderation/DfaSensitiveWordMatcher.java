package xin.v5ai.vault.moderation;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 线程安全的本地 DFA（确定有限自动机）敏感词匹配器。
 * <p>
 * 特性：
 * - 支持忽略大小写与中间穿插的空白/零宽/常见分隔符（如 "敏 感 词"、"敏.感_词"）；
 * - 区分高危拦截词（{@link ModerationDecision#BLOCK}）与疑似待审词（{@link ModerationDecision#REVIEW}），
 *   同一文本同时命中时 {@code BLOCK} 优先级高于 {@code REVIEW}；
 * - 词库热重载采用不可变根快照替换，读路径无锁。
 */
public class DfaSensitiveWordMatcher {

    public record WordEntry(String word, ModerationDecision decision) {
    }

    public record MatchReport(ModerationDecision decision, List<String> matchedTerms) {
        public boolean isEmpty() {
            return decision == ModerationDecision.PASS || matchedTerms.isEmpty();
        }
    }

    private static final class TrieNode {
        final Map<Character, TrieNode> children = new HashMap<>();
        String terminalWord;
        ModerationDecision decision;
    }

    private volatile TrieNode root = new TrieNode();
    private volatile int wordCount = 0;

    public void rebuild(Collection<WordEntry> entries) {
        TrieNode nextRoot = new TrieNode();
        int count = 0;
        if (entries != null) {
            for (WordEntry entry : entries) {
                if (entry == null || entry.word() == null) continue;
                String normalized = normalizeWord(entry.word());
                if (normalized.isEmpty()) continue;
                ModerationDecision decision = entry.decision() == ModerationDecision.REVIEW
                    ? ModerationDecision.REVIEW
                    : ModerationDecision.BLOCK;
                TrieNode cur = nextRoot;
                for (int i = 0; i < normalized.length(); i++) {
                    char ch = normalized.charAt(i);
                    cur = cur.children.computeIfAbsent(ch, k -> new TrieNode());
                }
                if (cur.terminalWord == null) {
                    count++;
                    cur.terminalWord = entry.word().trim();
                    cur.decision = decision;
                } else if (decision == ModerationDecision.BLOCK) {
                    cur.decision = ModerationDecision.BLOCK;
                }
            }
        }
        this.root = nextRoot;
        this.wordCount = count;
    }

    public int size() {
        return wordCount;
    }

    public MatchReport match(String... texts) {
        TrieNode snapshot = this.root;
        if (snapshot.children.isEmpty() || texts == null || texts.length == 0) {
            return new MatchReport(ModerationDecision.PASS, List.of());
        }

        Set<String> blockHits = new LinkedHashSet<>();
        Set<String> reviewHits = new LinkedHashSet<>();

        for (String text : texts) {
            if (text == null || text.isEmpty()) continue;
            scanText(snapshot, text, blockHits, reviewHits);
            if (blockHits.size() >= 10) {
                break;
            }
        }

        if (!blockHits.isEmpty()) {
            return new MatchReport(ModerationDecision.BLOCK, new ArrayList<>(blockHits));
        }
        if (!reviewHits.isEmpty()) {
            return new MatchReport(ModerationDecision.REVIEW, new ArrayList<>(reviewHits));
        }
        return new MatchReport(ModerationDecision.PASS, List.of());
    }

    private static void scanText(TrieNode root, String text, Set<String> blockHits, Set<String> reviewHits) {
        int len = text.length();
        for (int i = 0; i < len; i++) {
            char first = normalizeChar(text.charAt(i));
            if (isIgnorableSeparator(first)) continue;
            TrieNode cur = root.children.get(first);
            if (cur == null) continue;

            if (cur.terminalWord != null) {
                recordHit(cur, blockHits, reviewHits);
            }

            int skippedInMatch = 0;
            for (int j = i + 1; j < len; j++) {
                char ch = normalizeChar(text.charAt(j));
                if (isIgnorableSeparator(ch)) {
                    skippedInMatch++;
                    if (skippedInMatch > 4) {
                        break;
                    }
                    continue;
                }
                cur = cur.children.get(ch);
                if (cur == null) {
                    break;
                }
                skippedInMatch = 0;
                if (cur.terminalWord != null) {
                    recordHit(cur, blockHits, reviewHits);
                }
            }
        }
    }

    private static void recordHit(TrieNode node, Set<String> blockHits, Set<String> reviewHits) {
        if (node.decision == ModerationDecision.BLOCK) {
            if (blockHits.size() < 10) {
                blockHits.add(node.terminalWord);
            }
        } else if (node.decision == ModerationDecision.REVIEW) {
            if (reviewHits.size() < 10) {
                reviewHits.add(node.terminalWord);
            }
        }
    }

    public static String normalizeWord(String raw) {
        if (raw == null) return "";
        StringBuilder sb = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = normalizeChar(raw.charAt(i));
            if (!isIgnorableSeparator(c)) {
                sb.append(c);
            }
        }
        return sb.toString();
    }

    private static char normalizeChar(char ch) {
        // 全角 ASCII 转半角
        if (ch == '\u3000') {
            return ' ';
        }
        if (ch >= 0xFF01 && ch <= 0xFF5E) {
            ch = (char) (ch - 0xFEE0);
        }
        return Character.toLowerCase(ch);
    }

    private static boolean isIgnorableSeparator(char ch) {
        if (Character.isWhitespace(ch)) return true;
        if (ch == '\u200B' || ch == '\u200C' || ch == '\u200D' || ch == '\uFEFF') return true;
        return ch == '*' || ch == '.' || ch == '_' || ch == '-' || ch == '/' || ch == '|' || ch == '·' || ch == '•';
    }
}
