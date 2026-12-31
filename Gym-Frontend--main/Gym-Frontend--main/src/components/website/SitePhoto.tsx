import { useState, type ImgHTMLAttributes } from 'react';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'loading' | 'onLoad'> & {
  src: string;
  alt: string;
  /** Intrinsic size, so the page keeps its shape while the photo loads */
  width: number;
  height: number;
  /** The first photo on a page loads at once; the rest wait until they are near the screen */
  priority?: boolean;
};

/** A gym photo: reserves its space, loads lazily, and fades in once it has arrived. */
export default function SitePhoto({ src, alt, width, height, priority = false, className = '', ...rest }: Props) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  return (
    <img
      {...rest}
      src={src}
      alt={alt}
      width={width}
      height={height}
      decoding="async"
      loading={priority ? 'eager' : 'lazy'}
      {...(priority ? { fetchpriority: 'high' } : {})}
      onLoad={() => setLoadedSrc(src)}
      ref={(el) => { if (el?.complete && el.naturalWidth > 0 && loadedSrc !== src) setLoadedSrc(src); }}
      className={`img-fade ${loadedSrc === src ? 'is-loaded' : ''} ${className}`}
    />
  );
}
