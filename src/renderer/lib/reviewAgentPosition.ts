export interface SelectionBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface AgentBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const defaultAgentSize = { width: 440, height: 460 };
export const agentSizeKey = 'preview.reviewAgentSize';
const EDGE = 12;

export function clampAgentBox(
  box: AgentBox,
  viewport: { width: number; height: number },
): AgentBox {
  const width = Math.min(Math.max(320, box.width), Math.max(0, viewport.width - EDGE * 2));
  const height = Math.min(Math.max(280, box.height), Math.max(0, viewport.height - EDGE * 2));
  return {
    width,
    height,
    x: Math.max(EDGE, Math.min(box.x, viewport.width - width - EDGE)),
    y: Math.max(EDGE, Math.min(box.y, viewport.height - height - EDGE)),
  };
}

export function resizeReviewAgent(
  box: AgentBox,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): AgentBox {
  return clampAgentBox(
    {
      ...box,
      width: Math.min(size.width, viewport.width - box.x - EDGE),
      height: Math.min(size.height, viewport.height - box.y - EDGE),
    },
    viewport,
  );
}

export function placeReviewAgent(
  selection: SelectionBounds | undefined,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): AgentBox {
  const box = clampAgentBox({ ...size, x: EDGE, y: EDGE }, viewport);
  if (!selection)
    return clampAgentBox(
      { ...box, x: viewport.width - box.width - EDGE, y: viewport.height - box.height - EDGE },
      viewport,
    );
  const below = selection.bottom + 8;
  const above = selection.top - box.height - 8;
  // Keep the selected code visible, preferring below it and flipping above when it fits.
  const y = below + box.height <= viewport.height - EDGE ? below : above >= EDGE ? above : below;
  return clampAgentBox({ ...box, x: selection.left, y }, viewport);
}
