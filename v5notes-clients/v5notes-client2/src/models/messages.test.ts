import { describe, expect, it } from 'vitest'
import {
  getReadIds,
  isInboxPush,
  markReadIds,
  mergeMessageBox,
  parsePushPayload,
  resolveMessageCategory,
} from './messages'

describe('messages', () => {
  it('keeps only inbox push types', () => {
    expect(isInboxPush('notice')).toBe(true)
    expect(isInboxPush('message')).toBe(true)
    expect(isInboxPush('llm')).toBe(false)
  })

  it('maps notice source into notice category', () => {
    expect(resolveMessageCategory('message', 'notice')).toBe('notice')
    expect(resolveMessageCategory('message', 'backend')).toBe('system')
  })

  it('merges message box lists with notice first by time', () => {
    const storage = {
      data: {} as Record<string, string>,
      getItem(key: string) { return this.data[key] ?? null },
      setItem(key: string, value: string) { this.data[key] = value },
      removeItem(key: string) { delete this.data[key] },
      clear() { this.data = {} },
      key() { return null },
      get length() { return Object.keys(this.data).length },
    } as Storage
    markReadIds('u1', ['11'], storage)
    expect(getReadIds('u1', storage)).toEqual(['11'])
    const list = mergeMessageBox({
      systemList: [{ messageId: '11', type: 'message', source: 'backend', message: 'sys', createTime: '2026-01-01T00:00:00Z' }],
      noticeList: [{ messageId: '22', type: 'notice', source: 'notice', message: 'ann', createTime: '2026-01-02T00:00:00Z' }],
    }, '')
    expect(list).toHaveLength(2)
    expect(list[0].messageId).toBe('22')
    expect(list[0].category).toBe('notice')
    expect(list[1].category).toBe('system')
  })

  it('parses push json and plain text', () => {
    expect(parsePushPayload('{"type":"notice","message":"hello","messageId":"9"}')).toMatchObject({
      type: 'notice',
      message: 'hello',
      messageId: '9',
    })
    expect(parsePushPayload('plain')).toMatchObject({ type: 'message', message: 'plain' })
  })

  it('filters out admin-only vault publish governance messages from message box', () => {
    const list = mergeMessageBox({
      systemList: [
        {
          messageId: '101',
          type: 'message',
          source: 'backend',
          message: '单篇分享《测试笔记》已通过审核',
          path: '/vault/publish',
          data: { bizType: 'vault_publish_review_result', ownerType: 'share' },
          createTime: '2026-12-12T16:41:34Z',
        },
        {
          messageId: '102',
          type: 'message',
          source: 'backend',
          message: '待审批单篇分享：《测试笔记》',
          path: '/vault/publish?tab=reviews',
          data: { bizType: 'vault_publish_review' },
          createTime: '2026-12-12T16:40:00Z',
        },
        {
          messageId: '103',
          type: 'message',
          source: 'backend',
          message: '普通系统消息',
          createTime: '2026-12-12T16:30:00Z',
        },
      ],
      noticeList: [
        {
          messageId: '201',
          type: 'notice',
          source: 'notice',
          message: '[公告] 系统维护通知',
          createTime: '2026-12-12T16:35:00Z',
        },
      ],
    }, '')
    expect(list.map(item => item.messageId)).toEqual(['201', '103'])
  })
})
