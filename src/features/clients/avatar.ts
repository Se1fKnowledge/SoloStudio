import { AVATAR_LIMIT } from '@shared/client-profile';

function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

/** Рисуем только область, которую видно в круглом аватаре с object-cover. */
export async function prepareAvatar(
  file: File,
  fit: 'cover' | 'contain' = 'cover'
): Promise<string> {
  if (fit === 'contain' && file.size > 16 * 1024 * 1024) throw new Error('Файл больше 16 МБ');
  let image: ImageBitmap | HTMLImageElement;
  if (file.type === 'image/svg+xml') {
    // Векторное изображение храним только в растровом виде.
    image = new Image();
    image.src = await dataUrl(file);
    await image.decode();
  } else {
    image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  }

  try {
    if (
      file.size <= AVATAR_LIMIT * 0.75 &&
      Math.max(image.width, image.height) <= 1024 &&
      /^image\/(jpeg|png|gif|webp|avif)$/.test(file.type)
    ) {
      const original = await dataUrl(file);
      if (original.length <= AVATAR_LIMIT) return original;
    }

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Нет контекста рисования');
    const side =
      fit === 'contain' ? Math.max(image.width, image.height) : Math.min(image.width, image.height);
    const x = (image.width - side) / 2;
    const y = (image.height - side) / 2;
    for (let size = Math.min(side, 512); size > 0; size = Math.floor(size * 0.75)) {
      canvas.width = canvas.height = size;
      context.imageSmoothingQuality = 'high';
      if (fit === 'contain') {
        const scale = size / side;
        const w = image.width * scale;
        const h = image.height * scale;
        context.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
      } else context.drawImage(image, x, y, side, side, 0, 0, size, size);
      const result = canvas.toDataURL('image/webp', 0.9);
      if (result.startsWith('data:image/') && result.length <= AVATAR_LIMIT) return result;
    }
    throw new Error('Не удалось уменьшить фото');
  } finally {
    if (image instanceof ImageBitmap) image.close();
  }
}
