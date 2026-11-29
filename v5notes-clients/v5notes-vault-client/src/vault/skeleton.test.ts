// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { buildWelcomeNoteMarkdown } from './skeleton'
import {
  CREATE_WELCOME_NOTE_STORAGE_KEY,
  loadCreateWelcomeNotePref,
  saveCreateWelcomeNotePref,
} from './welcomePref'

describe('welcome note template and preference', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('renders standalone welcome-note.md with the vault name', () => {
    const content = buildWelcomeNoteMarkdown('测试库')

    expect(content).toContain('# 欢迎使用 测试库')
    expect(content).not.toContain('{{vaultName}}')
    expect(content).toContain('常用快捷键')
    expect(content).toContain('账户、云同步与备份')
    expect(content).toContain('系统托盘与开机启动')
  })

  it('defaults create welcome note preference to true and persists updates', () => {
    expect(loadCreateWelcomeNotePref()).toBe(true)

    saveCreateWelcomeNotePref(false)
    expect(localStorage.getItem(CREATE_WELCOME_NOTE_STORAGE_KEY)).toBe('false')
    expect(loadCreateWelcomeNotePref()).toBe(false)

    saveCreateWelcomeNotePref(true)
    expect(localStorage.getItem(CREATE_WELCOME_NOTE_STORAGE_KEY)).toBe('true')
    expect(loadCreateWelcomeNotePref()).toBe(true)
  })
})
