/** Geometry for the picture viewer, kept free of the DOM so it can be tested. */

export type ImageSize = { width: number; height: number };

/** Where the picture sits in the viewport. `x` and `y` are the offset of the
 * picture's top-left corner from the viewport's top-left corner, in viewport
 * pixels. `scale` is relative to the natural pixel size. */
export type ImageView = { scale: number; x: number; y: number };

/** A point in viewport coordinates. */
export type ImagePoint = { x: number; y: number };

export const imageZoomMin = 0.1;
export const imageZoomMax = 10;

export function clampImageScale(scale: number): number {
  return Math.min(Math.max(scale, imageZoomMin), imageZoomMax);
}

export function imageDataUrl(image: { mime: string; data: string }): string {
  return `data:${image.mime};base64,${image.data}`;
}

/** An encoded data URL, so text with non-ASCII characters survives. */
export function svgDataUrl(text: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
}

export function isSvgPath(path: string): boolean {
  return /\.svg$/i.test(path);
}

/** The scale that fits the whole picture in the viewport. A small picture
 * keeps its natural size. */
export function fitImageScale(natural: ImageSize, viewport: ImageSize): number {
  if (natural.width <= 0 || natural.height <= 0) return 1;
  // A detached viewport reports 0. Treat it as unscaled until it has a size.
  if (viewport.width <= 0 || viewport.height <= 0) return 1;
  return Math.min(viewport.width / natural.width, viewport.height / natural.height, 1);
}

export function fitImageView(natural: ImageSize, viewport: ImageSize): ImageView {
  const scale = fitImageScale(natural, viewport);
  return {
    scale,
    x: (viewport.width - natural.width * scale) / 2,
    y: (viewport.height - natural.height * scale) / 2,
  };
}

/** The picture pixel under a viewport point. */
export function imagePointAt(view: ImageView, point: ImagePoint): ImagePoint {
  return { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale };
}

/** Zooms around `point`, keeping the picture pixel under it in place. */
export function zoomImageView(
  view: ImageView,
  natural: ImageSize,
  viewport: ImageSize,
  point: ImagePoint,
  nextScale: number,
): ImageView {
  const scale = clampImageScale(nextScale);
  const anchor = imagePointAt(view, point);
  return clampImageView(
    { scale, x: point.x - anchor.x * scale, y: point.y - anchor.y * scale },
    natural,
    viewport,
  );
}

export function panImageView(
  view: ImageView,
  natural: ImageSize,
  viewport: ImageSize,
  dx: number,
  dy: number,
): ImageView {
  return clampImageView({ ...view, x: view.x + dx, y: view.y + dy }, natural, viewport);
}

/** Keeps the picture inside the viewport. A picture larger than the viewport
 * cannot expose empty space, and a smaller one cannot leave the viewport. */
export function clampImageView(view: ImageView, natural: ImageSize, viewport: ImageSize): ImageView {
  return {
    scale: view.scale,
    x: clampOffset(view.x, viewport.width, natural.width * view.scale),
    y: clampOffset(view.y, viewport.height, natural.height * view.scale),
  };
}

function clampOffset(offset: number, viewportSize: number, contentSize: number): number {
  const slack = viewportSize - contentSize;
  return Math.min(Math.max(offset, Math.min(0, slack)), Math.max(0, slack));
}
