const STYLE_ID = 'v5-mindmap-plugin-styles'
let styleRefCount = 0

const PLUGIN_CSS = `
.v5mm-root {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 360px;
  overflow: hidden;
  background: var(--bg, #faf9f6);
  color: var(--ink, #24292e);
  user-select: none;
  outline: none;
}

.v5mm-canvas {
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.v5mm-canvas svg {
  display: block;
}

.v5mm-toolbar {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px 6px;
  border-radius: 10px;
  background: var(--panel, rgba(255, 255, 255, 0.94));
  border: 1px solid var(--line, rgba(15, 23, 42, 0.12));
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.10);
  backdrop-filter: blur(8px);
  z-index: 20;
  max-width: calc(100% - 24px);
}

.v5mm-sep {
  width: 1px;
  height: 18px;
  margin: 0 4px;
  background: var(--line, rgba(15, 23, 42, 0.12));
  flex-shrink: 0;
}

.v5mm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  min-width: 30px;
  padding: 0 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink, #24292e);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.v5mm-btn:hover:not(:disabled) {
  background: var(--surface, rgba(15, 23, 42, 0.06));
}

.v5mm-btn:focus-visible {
  outline: 2px solid var(--accent, #2f6f4e);
  outline-offset: 1px;
}

.v5mm-btn:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.v5mm-btn svg {
  width: 16px;
  height: 16px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.v5mm-zoom-label {
  min-width: 42px;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: var(--muted, #64748b);
}

.v5mm-popover-anchor {
  position: relative;
  display: inline-flex;
}

.v5mm-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  min-width: 136px;
  padding: 4px;
  border-radius: 8px;
  background: var(--panel, #ffffff);
  border: 1px solid var(--line, rgba(15, 23, 42, 0.12));
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
  display: none;
  flex-direction: column;
  gap: 2px;
  z-index: 30;
}

.v5mm-menu[data-open='true'] {
  display: flex;
}

.v5mm-menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink, #24292e);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.v5mm-menu-item:hover {
  background: var(--surface, rgba(15, 23, 42, 0.06));
}

.v5mm-menu-item[aria-checked='true'] {
  color: var(--accent, #2f6f4e);
  font-weight: 600;
}

.v5mm-theme-menu {
  min-width: 196px;
}

.v5mm-theme-item {
  justify-content: flex-start;
  gap: 10px;
  padding: 6px 10px;
}

.v5mm-theme-swatch {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.v5mm-theme-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  border: 1px solid rgba(15, 23, 42, 0.16);
}

.v5mm-theme-meta {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.v5mm-theme-name {
  font-size: 12px;
  line-height: 1.3;
}

.v5mm-theme-desc {
  font-size: 10.5px;
  line-height: 1.25;
  color: var(--muted, #64748b);
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.v5mm-error-banner {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: none;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--danger-bg, #fef2f2);
  color: var(--danger, #b91c1c);
  border: 1px solid rgba(185, 28, 28, 0.25);
  font-size: 12px;
  z-index: 25;
  max-width: calc(100% - 32px);
}

.v5mm-error-banner[data-visible='true'] {
  display: flex;
}

.v5mm-error-action {
  padding: 4px 10px;
  border: 1px solid currentColor;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.v5mm-error-action:hover {
  background: rgba(185, 28, 28, 0.08);
}

.v5mm-root[data-editable='false'] .v5mm-edit-only {
  display: none;
}
`

export function acquirePluginStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  styleRefCount += 1
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = PLUGIN_CSS
    document.head.appendChild(style)
  }
  let released = false
  return () => {
    if (released) return
    released = true
    styleRefCount = Math.max(0, styleRefCount - 1)
    if (styleRefCount === 0) {
      document.getElementById(STYLE_ID)?.remove()
    }
  }
}
