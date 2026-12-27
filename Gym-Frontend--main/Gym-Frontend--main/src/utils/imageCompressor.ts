/**
 * Client-side high-resolution photo compression utility.
 * Compresses raw camera photos (from iPhone / Android up to 20MB)
 * down to clean ~40KB - 80KB JPEG thumbnails before uploading to the server.
 */

export interface CompressionOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number; // 0.1 to 1.0
}

export const compressImage = (
  file: File | Blob,
  options: CompressionOptions = {}
): Promise<{ file: File; dataUrl: string; sizeKb: number }> => {
  const { maxWidth = 480, maxHeight = 480, quality = 0.82 } = options;

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = (err) => reject(new Error('Failed to read file: ' + err));
    reader.onload = (readerEvent) => {
      const img = new Image();
      img.onerror = (err) => reject(new Error('Failed to parse image data: ' + err));
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        // Calculate aspect-ratio preserved dimensions
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return reject(new Error('Canvas 2D context not available'));
        }

        // Draw image onto canvas
        ctx.drawImage(img, 0, 0, width, height);

        // Convert canvas to compressed JPEG blob
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              return reject(new Error('Canvas toBlob failed'));
            }

            const compressedFile = new File([blob], 'avatar.jpg', {
              type: 'image/jpeg',
              lastModified: Date.now(),
            });

            const dataUrl = canvas.toDataURL('image/jpeg', quality);
            const sizeKb = Math.round(blob.size / 1024);

            resolve({
              file: compressedFile,
              dataUrl,
              sizeKb,
            });
          },
          'image/jpeg',
          quality
        );
      };

      img.src = readerEvent.target?.result as string;
    };

    reader.readAsDataURL(file);
  });
};

