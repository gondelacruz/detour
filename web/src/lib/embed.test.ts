import { describe, expect, it } from 'vitest';
import { embedOf } from './embed';

describe('embedOf', () => {
  it('plays TikTok, YouTube and Instagram posts in their own players only', () => {
    expect(embedOf('https://www.tiktok.com/@madridfood/video/7301234567890123456')).toBe('https://www.tiktok.com/player/v1/7301234567890123456');
    expect(embedOf('https://youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(embedOf('https://www.instagram.com/reel/C9xYz_12AbC/?igsh=x')).toBe('https://www.instagram.com/reel/C9xYz_12AbC/embed/');
    expect(embedOf('https://vm.tiktok.com/ZM/', 'https://www.tiktok.com/player/v1/7301234567890123456')).toBe('https://www.tiktok.com/player/v1/7301234567890123456');
    expect(embedOf('https://vm.tiktok.com/ZM/', 'https://evil.example/embed')).toBe('');
    expect(embedOf('https://casalucio.es/')).toBe('');
  });
});
