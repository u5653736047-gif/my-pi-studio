import {
  addPromptImage,
  base64ByteLength,
  canAddPromptImage,
  formatImageSize,
  isSupportedImageType,
  maxPromptImages,
  promptImageName,
  promptImagePayload,
  removePromptImage,
} from "./prompt-images";
import type { PromptImage } from "../models/prompt-image";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertTrue(value: boolean, message: string): void {
  if (!value) throw new Error(message);
}

function image(id: string, mime = "image/png"): PromptImage {
  return { id, name: `${id}.png`, mime, bytes: 10, width: 10, height: 10, data: "AAAA" };
}

assertTrue(isSupportedImageType("image/png"), "accepts png");
assertTrue(isSupportedImageType("IMAGE/JPEG"), "accepts jpeg in any case");
assertTrue(!isSupportedImageType("image/tiff"), "refuses tiff");
assertTrue(!isSupportedImageType("text/plain"), "refuses text");

assertEqual(base64ByteLength(""), 0, "counts no bytes for empty data");
assertEqual(base64ByteLength("AAA="), 2, "counts two bytes for one padding mark");
assertEqual(base64ByteLength("AA=="), 1, "counts one byte for two padding marks");
assertEqual(base64ByteLength("AAAA"), 3, "counts three bytes without padding");

assertEqual(promptImageName(1, "image/png"), "pasted-1.png", "names a png");
assertEqual(promptImageName(2, "image/jpeg"), "pasted-2.jpg", "names a jpeg");
assertEqual(promptImageName(3, "image/webp"), "pasted-3.webp", "names a webp");
assertEqual(promptImageName(4, "image/gif"), "pasted-4.gif", "names a gif");

assertEqual(formatImageSize(512), "512 B", "shows bytes");
assertEqual(formatImageSize(2048), "2.0 KB", "shows kilobytes");
assertEqual(formatImageSize(1024 * 1024 * 3), "3.0 MB", "shows megabytes");

let list: PromptImage[] = [];
for (let index = 0; index < maxPromptImages; index += 1) {
  assertTrue(canAddPromptImage(list), `accepts image ${index + 1}`);
  list = addPromptImage(list, image(`a${index}`));
}
assertEqual(list.length, maxPromptImages, "keeps every image up to the limit");
assertTrue(!canAddPromptImage(list), "stops at the limit");
assertEqual(addPromptImage(list, image("extra")).length, maxPromptImages, "keeps the limit when one more arrives");

const without = removePromptImage(list, "a0");
assertEqual(without.length, maxPromptImages - 1, "removes one image");
assertEqual(without.some((item) => item.id === "a0"), false, "removes the named image");
assertEqual(list.length, maxPromptImages, "leaves the original list alone");

const payload = promptImagePayload([image("p1")]);
assertEqual(payload.length, 1, "builds one payload item");
assertEqual(payload[0]?.name, "p1.png", "sends the file name");
assertEqual(payload[0]?.mime, "image/png", "sends the media type");
assertEqual(payload[0]?.data, "AAAA", "sends the base64 bytes");
assertEqual(promptImagePayload([]).length, 0, "builds no payload without images");
