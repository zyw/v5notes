import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import path from 'node:path'

function loadBundledReleaseNotes() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as { version?: string }
    const version = typeof pkg.version === 'string' ? pkg.version.trim() : ''
    if (!version) return null
    const candidates = [
      path.resolve(__dirname, `releases/${version}.md`),
      path.resolve(__dirname, `../../docs/releases/v${version}.md`),
    ]
    const file = candidates.find(candidate => fs.existsSync(candidate))
    if (!file) return null
    const raw = fs.readFileSync(file, 'utf-8').trim()
    const dateMatch = raw.match(/\*\*(?:发布日期|Release Date)[：:]\*\*\s*(\d{4}-\d{2}-\d{2})/i)
    const notes = raw
      .replace(/^\[简体中文\]\([^)]+\)\s*·\s*\[English\]\([^)]+\)\s*\n+/m, '')
      .trim()
    return { version, notes, pubDate: dateMatch?.[1] }
  } catch {
    return null
  }
}

const localEditor = process.env.V5MD_LOCAL_ROOT
const aliases: { find: string | RegExp; replacement: string }[] = localEditor
  ? ['core', 'view', 'vue'].map((name) => ({
      find: new RegExp(`^@v5md/${name}(?=/|$)`),
      replacement: path.resolve(localEditor, `packages/${name}/dist`),
    }))
  : []

aliases.push({
  find: '@v5notes/vault-plugin-api',
  replacement: path.resolve(__dirname, '../packages/vault-plugin-api/src/index.ts'),
})

export default defineConfig({
  plugins: [vue()],
  define: {
    __BUNDLED_RELEASE_NOTES__: JSON.stringify(loadBundledReleaseNotes()),
  },
  resolve: { alias: aliases },
  // Distinct from Cloud client2 (1420) so both can run side by side.
  server: { port: 1421, strictPort: true, host: '127.0.0.1' },
  clearScreen: false,
  test: {
    environment: 'node',
    // Vite 6 replaces CSS imports with empty strings in tests unless listed
    // here; the note export inlines `?raw` editor and KaTeX styles into the
    // exported file, so those imports must arrive intact.
    css: { include: [/\.css/] },
  },
})
