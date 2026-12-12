import { describe, expect, it } from 'vitest';
import {
  clampAgentBox,
  defaultAgentSize,
  placeReviewAgent,
  resizeReviewAgent,
} from './reviewAgentPosition.ts';

describe('review agent placement', () => {
  const viewport = { width: 1440, height: 900 };
  it('opens eight pixels below a selection when there is room', () => {
    expect(
      placeReviewAgent(
        { left: 420, right: 580, top: 100, bottom: 140 },
        defaultAgentSize,
        viewport,
      ),
    ).toMatchObject({ x: 420, y: 148 });
  });
  it('opens above a selection near the bottom', () => {
    expect(
      placeReviewAgent(
        { left: 420, right: 580, top: 800, bottom: 840 },
        defaultAgentSize,
        viewport,
      ),
    ).toMatchObject({ x: 420, y: 332 });
  });
  it('keeps a selection near the right edge inside the window', () => {
    const box = placeReviewAgent(
      { left: 1400, right: 1420, top: 100, bottom: 140 },
      defaultAgentSize,
      viewport,
    );
    expect(box.x + box.width).toBe(1428);
  });
  it('fits an oversized saved window on a smaller display', () => {
    expect(
      clampAgentBox({ x: 900, y: -100, width: 1000, height: 800 }, { width: 700, height: 500 }),
    ).toEqual({ x: 12, y: 12, width: 676, height: 476 });
  });
  it('stops a resize at the window edge without moving the header', () => {
    expect(
      resizeReviewAgent(
        { x: 900, y: 350, ...defaultAgentSize },
        { width: 1000, height: 1000 },
        viewport,
      ),
    ).toEqual({ x: 900, y: 350, width: 528, height: 538 });
  });
  it('keeps the header reachable after dragging beyond the window', () => {
    expect(clampAgentBox({ x: -300, y: 2000, ...defaultAgentSize }, viewport)).toMatchObject({
      x: 12,
      y: 428,
    });
  });
});
