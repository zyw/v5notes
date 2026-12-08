import { describe, expect, it } from 'vitest';
import {
  NOTICE_GROUP,
  PUSH_MESSAGE_SOURCE,
  PUSH_MESSAGE_TYPE,
  parsePushMessage,
  resolveNoticeGroup,
  resolveNoticeSeverity,
  resolveNoticeTitle
} from './push-message';

describe('push-message', () => {
  it('resolves report notification title and danger severity', () => {
    const payload = parsePushMessage(
      JSON.stringify({
        messageId: '1001',
        type: PUSH_MESSAGE_TYPE.MESSAGE,
        source: PUSH_MESSAGE_SOURCE.BACKEND,
        message: '收到内容举报：单篇分享《测试文档》（原因：违法违规）',
        path: '/vault/publish?tab=reports',
        data: { bizType: 'vault_publish_report', ownerType: 'share', ownerId: '42' }
      })
    );
    expect(resolveNoticeGroup(payload)).toBe(NOTICE_GROUP.SYSTEM);
    expect(resolveNoticeTitle(payload)).toBe('内容举报通知');
    expect(resolveNoticeSeverity(payload)).toBe('danger');
  });

  it('resolves review notification title and warning severity', () => {
    const payload = {
      type: PUSH_MESSAGE_TYPE.MESSAGE,
      source: PUSH_MESSAGE_SOURCE.BACKEND,
      data: { bizType: 'vault_publish_review' }
    };
    expect(resolveNoticeTitle(payload)).toBe('发布审批通知');
    expect(resolveNoticeSeverity(payload)).toBe('warning');
  });

  it('falls back to default title and info severity for general messages', () => {
    const payload = {
      type: PUSH_MESSAGE_TYPE.NOTICE,
      source: PUSH_MESSAGE_SOURCE.NOTICE,
      data: null
    };
    expect(resolveNoticeTitle(payload)).toBe('通知公告消息');
    expect(resolveNoticeSeverity(payload)).toBe('info');
  });
});
