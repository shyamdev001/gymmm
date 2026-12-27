import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { applyCloudinaryTransform, getPhotoUrl, DEFAULT_AVATAR_URL } from './helpers';

describe('member photos work for any gym\'s image account', () => {
  test('no photo, or the old shared default, shows the built-in avatar', () => {
    expect(getPhotoUrl('')).toBe(DEFAULT_AVATAR_URL);
    expect(getPhotoUrl('https://res.cloudinary.com/dovjfipbt/image/upload/v1744948014/default-avatar')).toBe(DEFAULT_AVATAR_URL);
    expect(getPhotoUrl('/images/default-avatar.svg')).toBe(DEFAULT_AVATAR_URL);
    expect(DEFAULT_AVATAR_URL).toBe('/images/default-avatar.svg');
  });

  test('a photo in this gym\'s own Cloudinary account is resized in the link itself (no proxy)', () => {
    expect(getPhotoUrl('https://res.cloudinary.com/mygym/image/upload/v123/gym-users/a.jpg'))
      .toBe('https://res.cloudinary.com/mygym/image/upload/w_200,h_200,c_fill,q_auto,f_auto/v123/gym-users/a.jpg');
  });

  test('a link that already has a size is left alone', () => {
    const url = 'https://res.cloudinary.com/mygym/image/upload/w_400,q_auto/v1/x.jpg';
    expect(applyCloudinaryTransform(url)).toBe(url);
  });

  test('other image links pass through unchanged', () => {
    expect(getPhotoUrl('https://example.com/me.png')).toBe('https://example.com/me.png');
  });

  test('the built-in avatar file exists and no other account is baked in', () => {
    expect(fs.existsSync(path.join(__dirname, '../../public/images/default-avatar.svg'))).toBe(true);
    const src = fs.readFileSync(path.join(__dirname, 'helpers.ts'), 'utf8')
      + fs.readFileSync(path.join(__dirname, '../components/RegistrationForm.tsx'), 'utf8');
    expect(src).not.toMatch(/dovjfipbt|['"`]\/img\//);
  });
});
