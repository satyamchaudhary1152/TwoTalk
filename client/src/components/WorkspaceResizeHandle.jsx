import { useRef, useState } from 'react';

const KEYBOARD_STEP = 24;

export default function WorkspaceResizeHandle({
  width,
  minWidth,
  maxWidth,
  onResize,
  onDraggingChange
}) {
  const [dragging, setDragging] = useState(false);
  const pointerStart = useRef(null);

  function finishDragging(pointerId) {
    if (!pointerStart.current || pointerStart.current.pointerId !== pointerId) return;
    pointerStart.current = null;
    setDragging(false);
    onDraggingChange(false);
  }

  function handlePointerDown(event) {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    pointerStart.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    onDraggingChange(true);
  }

  function handlePointerMove(event) {
    if (!pointerStart.current || pointerStart.current.pointerId !== event.pointerId) return;
    event.preventDefault();
    const nextWidth = pointerStart.current.startWidth + event.clientX - pointerStart.current.startX;
    onResize(nextWidth);
  }

  function handlePointerUp(event) {
    finishDragging(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function handleKeyDown(event) {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onResize(width - KEYBOARD_STEP);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onResize(width + KEYBOARD_STEP);
    } else if (event.key === 'Home') {
      event.preventDefault();
      onResize(minWidth);
    } else if (event.key === 'End') {
      event.preventDefault();
      onResize(maxWidth);
    }
  }

  return (
    <div
      className={`workspace-resize-handle${dragging ? ' is-dragging' : ''}`}
      role="separator"
      tabIndex={0}
      aria-label="Resize conversation list"
      aria-orientation="vertical"
      aria-controls="conversation-list-panel main-workspace"
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      aria-valuetext={`${width} pixels`}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={(event) => finishDragging(event.pointerId)}
      onLostPointerCapture={(event) => finishDragging(event.pointerId)}
    />
  );
}
