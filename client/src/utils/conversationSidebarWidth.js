export const DEFAULT_CONVERSATION_SIDEBAR_WIDTH = 340;
export const MIN_CONVERSATION_SIDEBAR_WIDTH = 280;
export const MAX_CONVERSATION_SIDEBAR_WIDTH = 480;
export const WORKSPACE_RESIZE_HANDLE_WIDTH = 8;
export const MIN_WORKSPACE_WIDTH = 320;

export function getConversationSidebarWidthBounds(viewportWidth) {
  if (viewportWidth <= 700) {
    return {
      min: MIN_CONVERSATION_SIDEBAR_WIDTH,
      max: MAX_CONVERSATION_SIDEBAR_WIDTH
    };
  }

  const navigationWidth = viewportWidth <= 900 ? 80 : 88;
  const availableWidth = viewportWidth
    - navigationWidth
    - WORKSPACE_RESIZE_HANDLE_WIDTH
    - MIN_WORKSPACE_WIDTH;
  return {
    min: MIN_CONVERSATION_SIDEBAR_WIDTH,
    max: Math.max(
      MIN_CONVERSATION_SIDEBAR_WIDTH,
      Math.min(MAX_CONVERSATION_SIDEBAR_WIDTH, availableWidth)
    )
  };
}

export function clampConversationSidebarWidth(width, viewportWidth) {
  const { min, max } = getConversationSidebarWidthBounds(viewportWidth);
  const value = Number(width);
  const normalized = Number.isFinite(value) ? Math.round(value) : DEFAULT_CONVERSATION_SIDEBAR_WIDTH;
  return Math.min(max, Math.max(min, normalized));
}
