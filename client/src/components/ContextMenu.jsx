import { useEffect, useRef } from 'react';

export function getMenuPosition(x, y, itemCount) {
  const width = 216;
  const height = itemCount * 44 + 14;
  return {
    left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - height - 8))
  };
}

export default function ContextMenu({ items, position, onClose }) {
  const menuRef = useRef(null);

  useEffect(() => {
    const menu = menuRef.current;
    const firstItem = menu?.querySelector('[role="menuitem"]');
    firstItem?.focus();

    function dismissOutside(event) {
      if (!menuRef.current?.contains(event.target)) onClose();
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const entries = Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]') ?? []);
      if (!entries.length) return;
      event.preventDefault();
      const currentIndex = entries.indexOf(document.activeElement);
      const nextIndex = event.key === 'Home' ? 0
        : event.key === 'End' ? entries.length - 1
          : currentIndex < 0
            ? (event.key === 'ArrowDown' ? 0 : entries.length - 1)
            : (currentIndex + (event.key === 'ArrowDown' ? 1 : entries.length - 1)) % entries.length;
      entries[nextIndex].focus();
    }

    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [items.length, onClose]);

  return (
    <div
      ref={menuRef}
      className="delete-action-menu"
      role="menu"
      aria-label="Message and conversation actions"
      style={{ left: position.left, top: position.top }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className={item.danger ? 'delete-action-danger' : ''}
          onClick={() => {
            item.onSelect();
            onClose();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
