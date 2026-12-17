import { describe, expect, it } from 'vitest';
import { sharedLink } from './share';

describe('a shared link', () => {
  it('is the url, or the first address in the text', () => {
    expect(sharedLink(new URLSearchParams({ url: 'https://pin.it/abc' }))).toBe('https://pin.it/abc');
    expect(sharedLink(new URLSearchParams({ text: 'Best ramen in Tokyo! https://www.instagram.com/p/XYZ/?igsh=1, enjoy' }))).toBe('https://www.instagram.com/p/XYZ/?igsh=1');
    expect(sharedLink(new URLSearchParams({ title: 'Nothing here' }))).toBe('');
  });
});
