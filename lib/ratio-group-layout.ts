/** Shared ratio-group composition rules; see docs/video-sizing.md. */
type RatioGroupTile = {
  height: number;
  left: number;
  top: number;
  width: number;
};

export type RatioGroupLayout = {
  height: number;
  tiles: RatioGroupTile[];
  width: number;
};

type RatioKind = 'horiz' | 'sqr' | 'vert' | 'other';

function ratioKind(value: number): RatioKind {
  if (Math.abs(value - (16 / 9)) < .04) return 'horiz';
  if (Math.abs(value - 1) < .04) return 'sqr';
  if (Math.abs(value - (9 / 16)) < .04) return 'vert';
  return 'other';
}

export function arrangeRatioGroup(ratios: number[], availableWidth: number, availableHeight: number, viewportWidth = availableWidth): RatioGroupLayout {
  const empty = { width: 0, height: 0, tiles: [] as RatioGroupTile[] };
  if (availableWidth <= 0 || availableHeight <= 0) return empty;
  const gap = Math.min(10, availableWidth / 4, availableHeight / 4);

  const kinds = ratios.map(ratioKind);
  const byKind = (kind: RatioKind) => kinds.indexOf(kind);
  const horiz = byKind('horiz');
  const sqr = byKind('sqr');
  const vert = byKind('vert');
  const tiles: Array<RatioGroupTile | undefined> = Array.from({ length: ratios.length });
  const add = (index: number, left: number, top: number, width: number, height: number) => {
    if (index >= 0) tiles[index] = { left, top, width, height };
  };
  const containerRatio = availableWidth / availableHeight;

  // Group A: 16:9 + 1:1 + 9:16.
  if (horiz >= 0 && sqr >= 0 && vert >= 0 && ratios.length === 3) {
    if (containerRatio <= 1.405) {
      const width = Math.min(availableWidth, (availableHeight - gap) / (9 / 16 + (25 / 52) * (16 / 9)));
      const topHeight = width * 9 / 16;
      const lowerWidth = width - gap;
      const squareWidth = lowerWidth * 27 / 52;
      const verticalWidth = lowerWidth * 25 / 52;
      const bottomHeight = verticalWidth * 16 / 9;
      add(horiz, 0, 0, width, topHeight);
      add(sqr, 0, topHeight + gap, squareWidth, squareWidth);
      add(vert, squareWidth + gap, topHeight + gap, verticalWidth, bottomHeight);
      return { width, height: topHeight + gap + bottomHeight, tiles: tiles as RatioGroupTile[] };
    }
    const width = Math.min(availableWidth, availableHeight / (4 / 9) + gap * 2);
    const contentWidth = width - gap * 2;
    const leftHeight = contentWidth * .27;
    const verticalWidth = contentWidth * .25;
    const verticalHeight = verticalWidth * 16 / 9;
    add(horiz, 0, (verticalHeight - leftHeight) / 2, contentWidth * .48, leftHeight);
    add(sqr, contentWidth * .48 + gap, (verticalHeight - leftHeight) / 2, contentWidth * .27, leftHeight);
    add(vert, contentWidth * .75 + gap * 2, 0, verticalWidth, verticalHeight);
    return { width, height: verticalHeight, tiles: tiles as RatioGroupTile[] };
  }

  // Group B: 16:9 + 1:1.
  if (horiz >= 0 && sqr >= 0 && ratios.length === 2) {
    if (containerRatio <= 4 / 3) {
      const width = Math.min(availableWidth, .64 * (availableHeight - gap));
      add(horiz, 0, 0, width, width * 9 / 16);
      add(sqr, 0, width * 9 / 16 + gap, width, width);
      return { width, height: width * 25 / 16 + gap, tiles: tiles as RatioGroupTile[] };
    }
    const width = Math.min(availableWidth, availableHeight / .36 + gap);
    const contentWidth = width - gap;
    const tileHeight = contentWidth * .36;
    add(horiz, 0, 0, contentWidth * 16 / 25, tileHeight);
    add(sqr, contentWidth * 16 / 25 + gap, 0, contentWidth * 9 / 25, tileHeight);
    return { width, height: tileHeight, tiles: tiles as RatioGroupTile[] };
  }

  // Group C follows the original 16x9-9x16.html stable width breakpoint.
  if (horiz >= 0 && vert >= 0 && ratios.length === 2) {
    if (viewportWidth <= 1100) {
      // Reserve 60% of the usable height for portrait before fitting either tile.
      // Scale the whole composition to width; never starve portrait with leftovers.
      const contentHeight = availableHeight - gap;
      const wideHeight = contentHeight * .4;
      const tallHeight = contentHeight * .6;
      const scale = Math.min(1, availableWidth / (wideHeight * 16 / 9), availableWidth / (tallHeight * 9 / 16));
      const horizontalHeight = wideHeight * scale;
      const verticalHeight = tallHeight * scale;
      const horizontalWidth = horizontalHeight * 16 / 9;
      const verticalWidth = verticalHeight * 9 / 16;
      const width = Math.max(horizontalWidth, verticalWidth);
      add(horiz, (width - horizontalWidth) / 2, 0, horizontalWidth, horizontalHeight);
      add(vert, (width - verticalWidth) / 2, horizontalHeight + gap, verticalWidth, verticalHeight);
      return { width, height: horizontalHeight + gap + verticalHeight, tiles: tiles as RatioGroupTile[] };
    }
    const width = Math.min(availableWidth, availableHeight / (16 / 27) + gap);
    const contentWidth = width - gap;
    const horizontalWidth = contentWidth * 2 / 3;
    const horizontalHeight = horizontalWidth * 9 / 16;
    const verticalWidth = contentWidth / 3;
    const verticalHeight = verticalWidth * 16 / 9;
    add(horiz, 0, (verticalHeight - horizontalHeight) / 2, horizontalWidth, horizontalHeight);
    add(vert, horizontalWidth + gap, 0, verticalWidth, verticalHeight);
    return { width, height: verticalHeight, tiles: tiles as RatioGroupTile[] };
  }

  // Group D: 1:1 + 9:16.
  if (sqr >= 0 && vert >= 0 && ratios.length === 2) {
    if (containerRatio <= 18 / 25) {
      const width = Math.min(availableWidth, .36 * (availableHeight - gap));
      add(sqr, 0, 0, width, width);
      add(vert, 0, width + gap, width, width * 16 / 9);
      return { width, height: width * 25 / 9 + gap, tiles: tiles as RatioGroupTile[] };
    }
    const width = Math.min(availableWidth, availableHeight * 9 / 8 + gap);
    const tileWidth = (width - gap) / 2;
    const verticalHeight = tileWidth * 16 / 9;
    add(sqr, 0, (verticalHeight - tileWidth) / 2, tileWidth, tileWidth);
    add(vert, tileWidth + gap, 0, tileWidth, verticalHeight);
    return { width, height: verticalHeight, tiles: tiles as RatioGroupTile[] };
  }

  // A one-ratio or unsupported group retains its intrinsic ratio within the supplied box.
  const ratio = ratios[0] || 16 / 9;
  const height = Math.min(availableHeight, availableWidth / ratio);
  return { width: height * ratio, height, tiles: [{ left: 0, top: 0, width: height * ratio, height }] };
}

