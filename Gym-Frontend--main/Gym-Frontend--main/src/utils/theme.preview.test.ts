import { afterEach, describe, expect, it } from 'vitest';
import { applyThemeToDom, setThemePreview } from './theme';

const brandHex = () => document.documentElement.style.getPropertyValue('--brand-hex');

describe('theme preview', () => {
  afterEach(() => setThemePreview(null));

  it('keeps a preview on screen when the saved theme is re-applied', () => {
    setThemePreview({ primaryHex: '#2563eb' });
    applyThemeToDom({ primaryHex: '#f59e0b' }, true); // e.g. the app refreshing after another save
    expect(brandHex()).toBe('#2563eb');
  });

  it('applies the saved theme again once the preview ends', () => {
    setThemePreview({ primaryHex: '#2563eb' });
    setThemePreview(null);
    applyThemeToDom({ primaryHex: '#f59e0b' }, true);
    expect(brandHex()).toBe('#f59e0b');
  });
});
