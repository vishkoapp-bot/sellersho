const localProductPhoto = /^\/static\/uploads\/products\/[a-z\d][a-z\d._-]{0,180}\.(?:webp|jpe?g|png|avif)$/i;

export function productDisplayImage(src: string): string {
  return localProductPhoto.test(src) ? `${src}?display=gray` : src;
}
