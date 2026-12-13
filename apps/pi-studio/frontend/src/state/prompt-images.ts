import type { PromptImage, PromptImageInput } from "../models/prompt-image";

/** One message may carry this many images. The Go backend enforces the same
 * number. */
export const maxPromptImages = 6;

/** Decoded size one image may reach before the composer refuses it. */
export const maxPromptImageBytes = 10 * 1024 * 1024;

/** Media types the backend stores, mapped to the file extension it uses. */
const imageExtensions: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
};

/** True for an image the composer can accept. */
export function isSupportedImageType(mime: string): boolean {
  return Object.hasOwn(imageExtensions, mime.toLowerCase());
}

/** How many bytes a base64 string holds. */
export function base64ByteLength(data: string): number {
  const trimmed = data.trim();
  if (trimmed.length === 0) return 0;
  const padding = trimmed.endsWith("==") ? 2 : trimmed.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding);
}

/** True when one more image fits in the message. */
export function canAddPromptImage(current: readonly PromptImage[]): boolean {
  return current.length < maxPromptImages;
}

/** True when the message has nothing to send yet. */
export function isEmptyPromptImageList(images: readonly PromptImage[]): boolean {
  return images.length === 0;
}

/** Returns a new list with the image appended, or the same list when the
 * message already holds the limit. */
export function addPromptImage(current: readonly PromptImage[], image: PromptImage): PromptImage[] {
  if (!canAddPromptImage(current)) return [...current];
  return [...current, image];
}

export function removePromptImage(current: readonly PromptImage[], id: string): PromptImage[] {
  return current.filter((image) => image.id !== id);
}

/** The name of the file the backend writes for one pasted image. */
export function promptImageName(index: number, mime: string): string {
  const extension = imageExtensions[mime.toLowerCase()] ?? "png";
  return `pasted-${index}.${extension}`;
}

/** The payload the backend stores. */
export function promptImagePayload(images: readonly PromptImage[]): PromptImageInput[] {
  return images.map((image) => ({ name: image.name, mime: image.mime, data: image.data }));
}

/** Short size label, such as "1.2 MB". */
export function formatImageSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
