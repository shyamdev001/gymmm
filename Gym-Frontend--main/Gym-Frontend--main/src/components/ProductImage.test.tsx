import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ProductImage from './ProductImage';

describe('ProductImage: a local drawing when there is no photo', () => {
  test('shows the real photo when there is one', () => {
    render(<ProductImage src="https://res.cloudinary.com/x/whey.jpg" alt="Whey" />);
    expect(screen.getByRole('img', { name: 'Whey' })).toHaveAttribute('src', 'https://res.cloudinary.com/x/whey.jpg');
    expect(screen.queryByTestId('product-image-fallback')).not.toBeInTheDocument();
  });

  test.each([[''], [undefined], [null], ['https://placehold.co/600x400?text=Product']])('no photo (%s): the local drawing, no outside request', (src) => {
    const { container } = render(<ProductImage src={src} alt="Shaker" />);
    expect(screen.getByTestId('product-image-fallback')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /shaker \(no photo\)/i })).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
  });

  test('a photo that fails to load is swapped for the drawing', () => {
    const { container } = render(<ProductImage src="https://example.com/broken.jpg" alt="Belt" />);
    fireEvent.error(container.querySelector('img')!);
    expect(screen.getByTestId('product-image-fallback')).toBeInTheDocument();
  });

  test('a new photo gets its own try after an earlier one failed', () => {
    const { container, rerender } = render(<ProductImage src="https://example.com/broken.jpg" alt="Belt" />);
    fireEvent.error(container.querySelector('img')!);
    rerender(<ProductImage src="https://example.com/good.jpg" alt="Belt" />);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://example.com/good.jpg');
  });
});
