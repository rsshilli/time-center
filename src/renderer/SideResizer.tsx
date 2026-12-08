import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { MIN_SIDE_WIDTH, SIDE_WIDTH_STEP, clampSideWidth } from "./sideWidth";

/**
 * The divider between the RyanBot chat list and the chat: drag it (or use the arrow keys) to widen the list, and
 * double-click it to go back to the automatic width that grows with the window.
 * @param props.layout The RyanBot area, to measure the room there is.
 * @param props.side The chat list, to read its width when a drag starts.
 * @param props.width The width you set, or null for the automatic one.
 * @param props.onChange Called with the new width while dragging, or null to go back to automatic.
 */
export function SideResizer({
  layout,
  side,
  width,
  onChange,
}: {
  layout: RefObject<HTMLElement | null>;
  side: RefObject<HTMLElement | null>;
  width: number | null;
  onChange: (width: number | null) => void;
}) {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  /** The width of the whole RyanBot area. */
  const available = () => layout.current?.clientWidth ?? window.innerWidth;

  /**
   * Starts a drag from where the list is now.
   * @param event The press.
   */
  const press = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startWidth: side.current?.getBoundingClientRect().width ?? MIN_SIDE_WIDTH };
  };

  /**
   * Widens or narrows the list as the pointer moves.
   * @param event The move.
   */
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current) {
      onChange(clampSideWidth(drag.current.startWidth + event.clientX - drag.current.startX, available()));
    }
  };

  /**
   * Left and right arrows move the divider, for the keyboard.
   * @param event The key.
   */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    const now = width ?? side.current?.getBoundingClientRect().width ?? MIN_SIDE_WIDTH;
    onChange(clampSideWidth(now + (event.key === "ArrowRight" ? SIDE_WIDTH_STEP : -SIDE_WIDTH_STEP), available()));
  };

  return (
    <div
      className="ryanbot-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Chat list width"
      aria-valuenow={width ?? undefined}
      tabIndex={0}
      title="Drag to widen the chat list. Double-click to go back to the automatic width."
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={() => onChange(null)}
      onKeyDown={onKeyDown}
    />
  );
}
