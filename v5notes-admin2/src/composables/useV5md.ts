import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { createVideoPlugin } from '@v5md/plugin-video';
import type { LocaleCode, ThemeId, V5mdPlugin } from '@v5md/view';
import { useThemeMode } from '@/composables/useThemeMode';
import request from '@/utils/request';

export function resolveV5mdLocale(locale: string): LocaleCode {
  return locale === 'en_US' ? 'en' : 'zh-CN';
}

export function resolveV5mdTheme(resolvedMode: 'dark' | 'light'): ThemeId {
  return resolvedMode === 'dark' ? 'one-dark' : 'paper';
}

export function useV5md() {
  const { locale } = useI18n();
  const { resolved } = useThemeMode();

  const v5mdLocale = computed<LocaleCode>(() => resolveV5mdLocale(locale.value));
  const v5mdTheme = computed<ThemeId>(() => resolveV5mdTheme(resolved.value));
  const v5mdPlugins = computed<V5mdPlugin[]>(() => [
    createVideoPlugin({ locale: v5mdLocale.value }) as unknown as V5mdPlugin
  ]);

  return {
    v5mdLocale,
    v5mdTheme,
    v5mdPlugins
  };
}

export async function uploadV5mdImage(file: File): Promise<string> {
  const formData = new FormData();
  formData.append('file', file);
  const res = (await request({
    url: '/basics/base/file',
    method: 'post',
    data: formData
  })) as { data?: { url?: string } };
  const url = res?.data?.url;
  if (!url) {
    throw new Error('Upload response missing file url');
  }
  return url;
}
