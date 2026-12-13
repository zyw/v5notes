export interface PreviewAssetCandidate {
  id: string;
  relPath?: string;
  fileName?: string;
}

const safeDecodePath = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const normalizeRelPath = (raw?: string): string => {
  if (!raw) return '';
  return raw.replace(/\\/g, '/').replace(/^\/+/, '');
};

export const resolveRelativePath = (baseRelPath: string | undefined, target: string): string => {
  const cleanTarget = safeDecodePath(target.split('#')[0].split('?')[0].trim()).replace(/\\/g, '/');
  if (!cleanTarget) return '';
  if (cleanTarget.startsWith('/')) return cleanTarget.replace(/^\/+/, '');
  const dirParts = normalizeRelPath(baseRelPath).split('/').slice(0, -1);
  const stack = [...dirParts];
  for (const seg of cleanTarget.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return stack.join('/');
};

const isExternalUrl = (raw: string): boolean => /^(?:https?:|data:|blob:|\/)/i.test(raw.trim());

export const splitImageTargetAndSuffix = (rawHref: string): { href: string; suffix: string } => {
  const trimmed = rawHref.trim();
  if (trimmed.startsWith('<') && trimmed.includes('>')) {
    const closeIdx = trimmed.indexOf('>');
    return {
      href: trimmed.slice(1, closeIdx).trim(),
      suffix: trimmed.slice(closeIdx + 1)
    };
  }
  const suffixIdx = trimmed.search(/\s+(?:["']|=(?:\d+%?x\d*%?|\d*%?x\d+%?)(?:\s|$))/i);
  if (suffixIdx > 0) {
    return {
      href: trimmed.slice(0, suffixIdx).trim(),
      suffix: trimmed.slice(suffixIdx)
    };
  }
  return { href: trimmed, suffix: '' };
};

export const hasLocalMarkdownImageRef = (rawMarkdown?: string): boolean => {
  if (!rawMarkdown) return false;
  for (const m of rawMarkdown.matchAll(/!\[[^\]]*\]\(([^)\n]+)\)/g)) {
    const { href } = splitImageTargetAndSuffix(m[1]);
    if (href && !isExternalUrl(href)) return true;
  }
  return /!\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]]*)?\]\]/.test(rawMarkdown);
};

export const findMatchingPreviewAsset = (
  target: string,
  baseRelPath: string | undefined,
  candidates: PreviewAssetCandidate[]
): PreviewAssetCandidate | undefined => {
  if (!target || isExternalUrl(target) || candidates.length === 0) return undefined;
  const decodedTarget = safeDecodePath(target.split('#')[0].split('?')[0].trim()).replace(/\\/g, '/');
  if (!decodedTarget) return undefined;
  const resolved = resolveRelativePath(baseRelPath, decodedTarget);
  const fileName = resolved.split('/').pop() || decodedTarget;
  return (
    candidates.find((a) => normalizeRelPath(a.relPath) === resolved) ||
    candidates.find((a) => normalizeRelPath(a.relPath) === decodedTarget) ||
    candidates.find((a) => normalizeRelPath(a.relPath) === target) ||
    candidates.find((a) => {
      const p = normalizeRelPath(a.relPath);
      return p.endsWith(`/${fileName}`) || p === fileName;
    }) ||
    candidates.find((a) => a.fileName === fileName)
  );
};

export const resolveMarkdownImageAssets = async (
  rawMarkdown: string,
  baseRelPath: string | undefined,
  candidates: PreviewAssetCandidate[],
  fetchBlob: (assetId: string) => Promise<Blob>
): Promise<{ markdown: string; createdUrls: string[] }> => {
  if (!rawMarkdown || candidates.length === 0) {
    return { markdown: rawMarkdown, createdUrls: [] };
  }

  const matched = new Map<string, PreviewAssetCandidate>();
  const collect = (rawTarget: string) => {
    const hit = findMatchingPreviewAsset(rawTarget, baseRelPath, candidates);
    if (hit) {
      matched.set(hit.id, hit);
    }
  };

  for (const m of rawMarkdown.matchAll(/!\[[^\]]*\]\(([^)\n]+)\)/g)) {
    const { href } = splitImageTargetAndSuffix(m[1]);
    collect(href);
  }
  for (const m of rawMarkdown.matchAll(/!\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]]*)?\]\]/g)) {
    collect(m[1].trim());
  }

  if (matched.size === 0) {
    return { markdown: rawMarkdown, createdUrls: [] };
  }

  const blobUrlById = new Map<string, string>();
  const createdUrls: string[] = [];
  await Promise.allSettled(
    Array.from(matched.values()).map(async (asset) => {
      try {
        const blob = await fetchBlob(asset.id);
        const url = URL.createObjectURL(blob);
        createdUrls.push(url);
        blobUrlById.set(asset.id, url);
      } catch {
        // 单个附件拉取失败时不阻断正文预览
      }
    })
  );

  let rewritten = rawMarkdown.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (full, alt: string, rawHref: string) => {
    const { href, suffix } = splitImageTargetAndSuffix(rawHref);
    const hit = findMatchingPreviewAsset(href, baseRelPath, candidates);
    const blobUrl = hit ? blobUrlById.get(hit.id) : undefined;
    if (!blobUrl) return full;
    return `![${alt}](${blobUrl}${suffix})`;
  });

  rewritten = rewritten.replace(/!\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|([^\]]*))?\]\]/g, (full, target: string, alias?: string) => {
    const hit = findMatchingPreviewAsset(target.trim(), baseRelPath, candidates);
    const blobUrl = hit ? blobUrlById.get(hit.id) : undefined;
    if (!blobUrl) return full;
    const alt = (alias || target).trim();
    return `![${alt}](${blobUrl})`;
  });

  return { markdown: rewritten, createdUrls };
};
