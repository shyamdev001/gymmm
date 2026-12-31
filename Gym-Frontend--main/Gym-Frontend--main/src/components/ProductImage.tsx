import React, { useState } from 'react';

interface ProductImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  /** Classes for the box shown when there is no photo. Defaults to filling the space. */
  fallbackClassName?: string;
  loading?: 'lazy' | 'eager';
}

// Old products were saved with a placehold.co picture instead of none
const hasRealPhoto = (src?: string | null): src is string => {
  const s = (src || '').trim();
  return Boolean(s) && !/^https?:\/\/(www\.)?placehold\.co\//i.test(s);
};

/**
 * A product photo, or a plain local drawing when the product has no photo
 * (empty, an old placeholder link, or a link that fails to load).
 */
const ProductImage: React.FC<ProductImageProps> = ({ src, alt, className = '', fallbackClassName = 'h-full w-full', loading }) => {
  // Remember which link failed, so a new photo gets its own try
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (hasRealPhoto(src) && failedSrc !== src) {
    return <img src={src} alt={alt} loading={loading} className={className} onError={() => setFailedSrc(src)} />;
  }

  return (
    <span
      role="img"
      aria-label={alt ? `${alt} (no photo)` : 'No photo'}
      data-testid="product-image-fallback"
      className={`flex items-center justify-center bg-slate-100 text-slate-400 ${fallbackClassName}`}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-1/2 max-h-16 w-1/2 max-w-16">
        <path d="M21 8 12 3 3 8v8l9 5 9-5V8Z" />
        <path d="m3 8 9 5 9-5" />
        <path d="M12 13v8" />
      </svg>
    </span>
  );
};

export default ProductImage;
