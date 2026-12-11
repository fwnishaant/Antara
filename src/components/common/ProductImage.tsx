'use client';

import React, { useEffect, useRef, useState } from 'react';
import { responsiveSrcSet } from '@/lib/imageSrcSet';

interface ProductImageProps {
  src: string;
  alt: string;
  className?: string;
  category?: string;
  /** How wide the image is drawn, for picking a download size. Defaults to a product-grid cell. */
  sizes?: string;
  /** Above the fold: fetch now at high priority instead of waiting to scroll into view. */
  priority?: boolean;
}

const FALLBACK_IMAGES: Record<string, string> = {
  Electronics: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=800&q=80',
  Fashion: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=800&q=80',
  Fitness: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=800&q=80',
  Accessories: 'https://images.unsplash.com/photo-1544816155-12df9643f363?w=800&q=80',
  Home: 'https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=800&q=80',
};

export const ProductImage: React.FC<ProductImageProps> = ({
  src,
  alt,
  className = '',
  category = 'Electronics',
  sizes = '(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw',
  priority = false,
}) => {
  const [imgSrc, setImgSrc] = useState(src);
  const [hasError, setHasError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  // A cached image can finish before React attaches onLoad; check once after mount.
  useEffect(() => {
    if (ref.current?.complete && ref.current.naturalWidth > 0) setLoaded(true);
  }, [imgSrc]);

  const handleError = () => {
    if (!hasError) {
      setHasError(true);
      const fallback = FALLBACK_IMAGES[category] || FALLBACK_IMAGES['Electronics'];
      setImgSrc(fallback);
    }
  };

  // A plain <img> on purpose: merchants can give a product an image from any host, and next/image
  // throws for hosts not listed in next.config (allowing all would make the app an open image proxy).
  // Unsplash URLs already arrive resized (?w=800&q=80), and onError swaps in a category fallback.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={imgSrc}
      srcSet={responsiveSrcSet(imgSrc)}
      sizes={sizes}
      decoding="async"
      alt={alt}
      onError={handleError}
      onLoad={() => setLoaded(true)}
      ref={ref}
      className={`${className} transition-opacity duration-500 ${loaded ? 'opacity-100' : 'opacity-0'}`}
      loading={priority ? 'eager' : 'lazy'}
      // React 18 passes the lower-case attribute through unchanged.
      {...{ fetchpriority: priority ? 'high' : 'auto' }}
    />
  );
};
