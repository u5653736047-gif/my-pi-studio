export const SCROLLBAR_MIN_THUMB_HEIGHT = 32;
export const SCROLLBAR_PROXIMITY_PX = 56;

export type ScrollbarMetricsInput = {
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
  trackHeight: number;
  minThumbHeight?: number;
};

export type ScrollbarMetrics = {
  scrollable: boolean;
  thumbHeight: number;
  thumbOffset: number;
  maxScrollTop: number;
  maxThumbOffset: number;
};

export function computeScrollbarMetrics(input: ScrollbarMetricsInput): ScrollbarMetrics {
  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  if (maxScrollTop <= 1 || input.clientHeight <= 0 || input.trackHeight <= 0) {
    return {
      scrollable: false,
      thumbHeight: 0,
      thumbOffset: 0,
      maxScrollTop: 0,
      maxThumbOffset: 0,
    };
  }
  const minThumb = Math.min(input.minThumbHeight ?? SCROLLBAR_MIN_THUMB_HEIGHT, input.trackHeight);
  const proportionalThumb = (input.clientHeight / input.scrollHeight) * input.trackHeight;
  const thumbHeight = Math.max(minThumb, Math.min(input.trackHeight, proportionalThumb));
  const maxThumbOffset = Math.max(0, input.trackHeight - thumbHeight);
  const clampedScrollTop = Math.max(0, Math.min(maxScrollTop, input.scrollTop));
  const thumbOffset = (clampedScrollTop / maxScrollTop) * maxThumbOffset;
  return {
    scrollable: true,
    thumbHeight,
    thumbOffset,
    maxScrollTop,
    maxThumbOffset,
  };
}

export function scrollTopFromThumbOffset(offset: number, metrics: ScrollbarMetrics): number {
  if (!metrics.scrollable || metrics.maxThumbOffset <= 0) return 0;
  const clamped = Math.max(0, Math.min(metrics.maxThumbOffset, offset));
  return (clamped / metrics.maxThumbOffset) * metrics.maxScrollTop;
}

export function isPointerNearRightEdge(
  clientX: number,
  containerRight: number,
  proximityPx = SCROLLBAR_PROXIMITY_PX,
): boolean {
  const distance = containerRight - clientX;
  return distance >= 0 && distance <= proximityPx;
}
