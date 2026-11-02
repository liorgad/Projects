import { describe, it, expect } from 'vitest';
import { escapeHtml } from '../public/js/dom.js';

describe('escapeHtml', () => {
  it('neutralises markup in third-party strings', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(escapeHtml('a & "b" \'c\'')).toBe('a &amp; &quot;b&quot; &#39;c&#39;');
  });
  it('leaves Hebrew and digits alone', () => {
    expect(escapeHtml('480 ירושלים')).toBe('480 ירושלים');
  });
  it('turns non-strings into strings', () => {
    expect(escapeHtml(42)).toBe('42');
    expect(escapeHtml(null)).toBe('');
  });
});
