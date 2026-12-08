import { describe, expect, it } from 'vitest';
import { buildLineNumberGutter, highlightCode, resolveCodeLanguage } from './codeHighlight';

describe('codeHighlight utils', () => {
  it('resolves json and js languages from file name, suffix, or MIME type', () => {
    expect(resolveCodeLanguage('manifest.json')).toBe('json');
    expect(resolveCodeLanguage('.v5notes/appearance.json')).toBe('json');
    expect(resolveCodeLanguage('main.js')).toBe('javascript');
    expect(resolveCodeLanguage('bundle.mjs')).toBe('javascript');
    expect(resolveCodeLanguage('config.cjs')).toBe('javascript');
    expect(resolveCodeLanguage('', 'json')).toBe('json');
    expect(resolveCodeLanguage('', 'js')).toBe('javascript');
    expect(resolveCodeLanguage('blob', '', 'application/json; charset=utf-8')).toBe('json');
    expect(resolveCodeLanguage('blob', '', 'text/javascript')).toBe('javascript');
    expect(resolveCodeLanguage('theme.css')).toBeNull();
    expect(resolveCodeLanguage('readme.md')).toBeNull();
  });

  it('highlights valid json and javascript snippets', () => {
    const jsonRes = highlightCode('{"id": "v5-mindmap", "enabled": true}', 'json');
    expect(jsonRes.highlighted).toBe(true);
    expect(jsonRes.truncated).toBe(false);
    expect(jsonRes.html).toContain('hljs-attr');
    expect(jsonRes.html).toContain('hljs-string');
    expect(jsonRes.html).toContain('hljs-literal');

    const jsRes = highlightCode('const count = 42;\nexport default function run() { return count; }', 'javascript');
    expect(jsRes.highlighted).toBe(true);
    expect(jsRes.truncated).toBe(false);
    expect(jsRes.html).toContain('hljs-keyword');
    expect(jsRes.html).toContain('hljs-number');
  });

  it('escapes HTML safely when language is unsupported or content exceeds size cap', () => {
    const plain = highlightCode('<script>alert(1)</script>', null);
    expect(plain.highlighted).toBe(false);
    expect(plain.html).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');

    const huge = 'const x = 1;\n'.repeat(20_000);
    const largeRes = highlightCode(huge, 'javascript');
    expect(largeRes.highlighted).toBe(false);
    expect(largeRes.truncated).toBe(true);
  });

  it('builds accurate line number gutters', () => {
    expect(buildLineNumberGutter('')).toBe('');
    expect(buildLineNumberGutter('a')).toBe('1');
    expect(buildLineNumberGutter('a\nb\nc')).toBe('1\n2\n3');
  });
});
