import { MAX_ATTACHMENT_BYTES, isAcceptedName } from './attachment';

const MAX_SIDE = 2048;

/**
 * Deja un archivo elegido listo para subir, o explica por qué no se puede. Las fotos del
 * móvil suelen pasar del límite, así que se reducen aquí.
 */
export async function prepareFile(file: File): Promise<{ file: File } | { error: string }> {
  const image = file.type.startsWith('image/');
  const supported = isAcceptedName(file.name);
  if (image && (!supported || file.size > MAX_ATTACHMENT_BYTES)) {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff'; // el JPEG no tiene transparencia
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
      if (blob && blob.size <= MAX_ATTACHMENT_BYTES) {
        return { file: new File([blob], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' }) };
      }
    } catch { /* el navegador no sabe abrir ese formato */ }
    return { error: 'No se pudo preparar esta foto. Guárdala como JPG o PNG y prueba otra vez.' };
  }
  if (!supported) return { error: 'Este tipo de archivo no se puede enviar. Prueba con PDF, Word, Excel, PowerPoint, texto, JPG, PNG o MP3.' };
  if (file.size === 0) return { error: 'El archivo está vacío.' };
  if (file.size > MAX_ATTACHMENT_BYTES) return { error: 'El archivo pesa más de 4 MB. Redúcelo o envíalo en partes.' };
  return { file };
}
