import {
  base64ByteLength,
  canAddPromptImage,
  isSupportedImageType,
  maxPromptImageBytes,
  maxPromptImages,
  promptImageName,
} from "../state/prompt-images";
import type { PromptImage } from "../models/prompt-image";

/** Longest edge an image keeps. Pi resizes to the same limit before it sends
 * the image to the model. */
const maxImageEdge = 2000;
/** Size at which the encoder switches to JPEG, then to a smaller edge. */
const jpegSwapBytes = 4 * 1024 * 1024;

/** True for a file the composer can turn into a prompt image. */
export function isImageFile(file: File): boolean {
  return isSupportedImageType(file.type);
}

function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(file);
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("无法读取图片"));
    };
    image.src = url;
  });
}

function sourceSize(source: ImageBitmap | HTMLImageElement): { width: number; height: number } {
  return source instanceof HTMLImageElement
    ? { width: source.naturalWidth, height: source.naturalHeight }
    : { width: source.width, height: source.height };
}

function drawScaled(
  source: ImageBitmap | HTMLImageElement,
  edge: number,
): { canvas: HTMLCanvasElement; width: number; height: number } {
  const { width, height } = sourceSize(source);
  const scale = Math.min(1, edge / Math.max(width, height, 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法处理图片");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { canvas, width: canvas.width, height: canvas.height };
}

function encode(canvas: HTMLCanvasElement, mime: string, quality?: number): string {
  return canvas.toDataURL(mime, quality).replace(/^data:[^,]*,/, "");
}

/** Turns one pasted file into an image the composer can send: scaled down,
 * encoded, and base64 for the backend. */
export async function readPromptImage(file: File, index: number): Promise<PromptImage> {
  if (!isImageFile(file)) throw new Error("只支持 PNG、JPEG、WebP、GIF 和 BMP 图片");
  const bitmap = await loadBitmap(file);
  try {
    let edge = maxImageEdge;
    let mime = file.type.toLowerCase() === "image/jpeg" ? "image/jpeg" : "image/png";
    let quality: number | undefined;
    let data = "";
    let width = 0;
    let height = 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const drawn = drawScaled(bitmap, edge);
      mime = quality === undefined ? "image/png" : "image/jpeg";
      data = encode(drawn.canvas, mime, quality);
      width = drawn.width;
      height = drawn.height;
      if (base64ByteLength(data) <= jpegSwapBytes) break;
      // A photo as PNG passes the inline limit. JPEG keeps the quality and
      // cuts the bytes.
      if (quality === undefined) {
        quality = 0.9;
        continue;
      }
      edge = Math.round(edge * 0.7);
    }
    const bytes = base64ByteLength(data);
    if (bytes > maxPromptImageBytes) throw new Error("图片太大，请先裁剪");
    return {
      id: `image-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: promptImageName(index, mime),
      mime,
      bytes,
      width,
      height,
      data,
    };
  } finally {
    if (bitmap instanceof ImageBitmap) bitmap.close();
  }
}

/** Turns the image files of one paste or drop into prompt images. Stops at the
 * message limit. */
export async function readPromptImageFiles(
  files: readonly File[],
  current: readonly PromptImage[],
): Promise<{ images: PromptImage[]; error: string }> {
  const images: PromptImage[] = [];
  let error = "";
  for (const file of files) {
    if (!canAddPromptImage([...current, ...images])) {
      error = `一条消息最多 ${maxPromptImages} 张图片`;
      break;
    }
    try {
      images.push(await readPromptImage(file, current.length + images.length + 1));
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "无法读取图片";
    }
  }
  return { images, error };
}
