<script setup lang="ts">
import { computed } from 'vue'
import { vaultOnColor } from '../appearance/vaultColors'
import {
  VAULT_BADGE_ICONS,
  clampBadgeText,
  type VaultBadgeConfig,
} from '../appearance/vaultBadge'

const props = withDefaults(
  defineProps<{
    name: string
    color: string
    badge: VaultBadgeConfig
    size?: 'rail' | 'sm' | 'md' | 'preview'
  }>(),
  {
    size: 'md',
  },
)

const iconSvg = computed(() => {
  if (props.badge.badgeType !== 'icon') return null
  const found = VAULT_BADGE_ICONS.find(item => item.id === props.badge.badgeIcon)
  return found?.svg ?? VAULT_BADGE_ICONS[0]!.svg
})

const displayText = computed(() => {
  if (props.badge.badgeType === 'text') {
    const clamped = clampBadgeText(props.badge.badgeText ?? '')
    if (clamped) return clamped
  }
  const first = Array.from(props.name.trim())[0]
  return first || 'V'
})

const isTwoChars = computed(() => Array.from(displayText.value).length > 1)
const onColor = computed(() => vaultOnColor(props.color))
</script>

<template>
  <span
    class="vbadge"
    :class="[`vbadge--${size}`, { 'is-two': !iconSvg && isTwoChars }]"
    :style="{ '--vbadge-bg': color, '--vbadge-fg': onColor }"
    aria-hidden="true"
  >
    <svg v-if="iconSvg" viewBox="0 0 24 24" v-html="iconSvg" />
    <span v-else class="vbadge-text">{{ displayText }}</span>
  </span>
</template>
