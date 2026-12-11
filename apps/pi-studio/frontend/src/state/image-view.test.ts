import {
  clampImageView,
  fitImageScale,
  fitImageView,
  imageDataUrl,
  imagePointAt,
  imageZoomMax,
  imageZoomMin,
  isSvgPath,
  panImageView,
  svgDataUrl,
  zoomImageView,
  type ImageSize,
  type ImageView,
} from "./image-view";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertClose(actual: number, expected: number, message: string): void {
  if (Math.abs(actual - expected) > 1e-9) {
    throw new Error(`${message}: expected ${expected}, got ${actual}`);
  }
}

function assertPoint(actual: { x: number; y: number }, x: number, y: number, message: string): void {
  assertClose(actual.x, x, `${message} (x)`);
  assertClose(actual.y, y, `${message} (y)`);
}

assertEqual(
  imageDataUrl({ mime: "image/png", data: "AAAA" }),
  "data:image/png;base64,AAAA",
  "a raster image becomes a base64 data URL",
);

const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>图片</text></svg>';
assertEqual(
  svgDataUrl(svg),
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  "SVG text becomes an encoded data URL",
);
assertEqual(decodeURIComponent(svgDataUrl(svg).split(",")[1]!), svg, "the SVG text survives the round trip");

assertEqual(isSvgPath("assets/logo.svg"), true, "a relative SVG path");
assertEqual(isSvgPath("C:\\workspace\\Logo.SVG"), true, "the extension is case-insensitive");
assertEqual(isSvgPath("assets/logo.svg.bak"), false, "a longer extension is not SVG");
assertEqual(isSvgPath("assets/logo.png"), false, "a raster path is not SVG");

const small: ImageSize = { width: 100, height: 50 };
const large: ImageSize = { width: 800, height: 600 };
const viewport: ImageSize = { width: 400, height: 300 };

const smallFit = fitImageView(small, viewport);
assertEqual(smallFit.scale, 1, "a small picture is not enlarged");
assertClose(smallFit.x, 150, "a small picture is centred (x)");
assertClose(smallFit.y, 125, "a small picture is centred (y)");

const largeFit = fitImageView(large, viewport);
assertEqual(largeFit.scale, 0.5, "a large picture fits the viewport");
assertClose(largeFit.x, 0, "a fitted picture starts at the left edge");
assertClose(largeFit.y, 0, "a fitted picture starts at the top edge");

assertEqual(
  fitImageScale({ width: 1000, height: 1000 }, { width: 0, height: 0 }),
  1,
  "a viewport without a size does not scale the picture",
);

const square: ImageSize = { width: 1000, height: 1000 };
const squareFit: ImageView = { scale: 0.3, x: 50, y: 0 };
assertPoint(imagePointAt(squareFit, { x: 200, y: 150 }), 500, 500, "a viewport point maps to the picture pixel");

const anchored = zoomImageView(squareFit, square, viewport, { x: 200, y: 150 }, 0.6);
assertEqual(anchored.scale, 0.6, "the zoom keeps the requested scale");
assertClose(anchored.x, -100, "the anchored zoom moves the picture (x)");
assertClose(anchored.y, -150, "the anchored zoom moves the picture (y)");
assertPoint(imagePointAt(anchored, { x: 200, y: 150 }), 500, 500, "the picture pixel under the cursor stays put");

const corner = zoomImageView(largeFit, large, viewport, { x: 100, y: 100 }, 1);
assertPoint(imagePointAt(corner, { x: 100, y: 100 }), 200, 200, "an off-centre anchor also holds");

assertEqual(zoomImageView(squareFit, square, viewport, { x: 0, y: 0 }, 1000).scale, imageZoomMax, "the zoom stops at the maximum");
assertEqual(zoomImageView(squareFit, square, viewport, { x: 0, y: 0 }, 0.0001).scale, imageZoomMin, "the zoom stops at the minimum");

const panned = panImageView({ scale: 1, x: -100, y: -100 }, square, viewport, 50, 50);
assertClose(panned.x, -50, "a pan inside the range moves freely (x)");
assertClose(panned.y, -50, "a pan inside the range moves freely (y)");

const farPan = panImageView({ scale: 1, x: -100, y: -100 }, square, viewport, 5000, 5000);
assertClose(farPan.x, 0, "a large picture cannot be dragged past the left edge");
assertClose(farPan.y, 0, "a large picture cannot be dragged past the top edge");

const backPan = panImageView({ scale: 1, x: -100, y: -100 }, square, viewport, -5000, -5000);
assertClose(backPan.x, -600, "a large picture cannot be dragged past the right edge");
assertClose(backPan.y, -700, "a large picture cannot be dragged past the bottom edge");

const smallPan = clampImageView({ scale: 1, x: 150, y: 125 }, small, viewport);
assertClose(smallPan.x, 150, "a small picture keeps its offset inside the viewport (x)");
assertClose(smallPan.y, 125, "a small picture keeps its offset inside the viewport (y)");

const smallLeft = panImageView({ scale: 1, x: 150, y: 125 }, small, viewport, -500, -500);
assertClose(smallLeft.x, 0, "a small picture cannot leave the left edge");
assertClose(smallLeft.y, 0, "a small picture cannot leave the top edge");

const smallRight = panImageView({ scale: 1, x: 150, y: 125 }, small, viewport, 5000, 5000);
assertClose(smallRight.x, 300, "a small picture cannot leave the right edge");
assertClose(smallRight.y, 250, "a small picture cannot leave the bottom edge");
