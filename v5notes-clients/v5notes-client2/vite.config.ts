import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import path from 'node:path'

function cleanReleaseNotes(raw: string): string {
  return raw
    .trim()
    .replace(/^\[简体中文\]\([^)]+\)\s*·\s*\[English\]\([^)]+\)\s*\n+/m, '')
    .trim()
}

function loadBundledReleaseNotes() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as { version?: string }
    const version = typeof pkg.version === 'string' ? pkg.version.trim() : ''
    if (!version) return null
    const zhCandidates = [
      path.resolve(__dirname, `releases/${version}.md`),
      path.resolve(__dirname, `../../docs/releases/v${version}.md`),
    ]
    const enCandidates = [
      path.resolve(__dirname, `releases/${version}.en.md`),
      path.resolve(__dirname, `../../docs/releases/v${version}.en.md`),
    ]
    const zhFile = zhCandidates.find(candidate => fs.existsSync(candidate))
    const enFile = enCandidates.find(candidate => fs.existsSync(candidate))
    if (!zhFile && !enFile) return null
    const rawZh = zhFile ? fs.readFileSync(zhFile, 'utf-8') : ''
    const rawEn = enFile ? fs.readFileSync(enFile, 'utf-8') : ''
    const dateMatch = (rawZh || rawEn).match(/\*\*(?:发布日期|Release Date)[：:]\*\*\s*(\d{4}-\d{2}-\d{2})/i)
    return {
      version,
      notesZh: cleanReleaseNotes(rawZh),
      notesEn: cleanReleaseNotes(rawEn),
      pubDate: dateMatch?.[1],
    }
  } catch {
    return null
  }
}

const localEditor = process.env.V5MD_LOCAL_ROOT
const aliases: { find: string | RegExp; replacement: string }[] = localEditor
  ? ['core', 'view', 'vue'].map(name => ({
      find: new RegExp(`^@v5md/${name}(?=/|$)`),
      replacement: path.resolve(localEditor, `packages/${name}/dist`),
    }))
  : []

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd())
  const port = Number(env.VITE_APP_PORT || 1420)

  return {
    plugins: [vue()],
    define: {
      __BUNDLED_RELEASE_NOTES__: JSON.stringify(loadBundledReleaseNotes()),
    },
    resolve: { alias: aliases },
    server: { port, strictPort: true, host: '127.0.0.1' },
    clearScreen: false,
  }
})
