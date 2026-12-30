import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type WheelEvent,
} from 'react';
import { KEY } from '../../platform/keys';
import { useScreenState } from '../navigation';

interface Props {
  /** Used to remember the position on this screen. */
  name: string;
  /** Read aloud. */
  label: string;
  count: number;
  columns?: number;
  /** Height of a row, with its spacing. */
  rowHeight: number;
  /** Rows that fit in the visible area. */
  visibleRows: number;
  /** Row, from the top, where the active item rests while the list slides. */
  restingRow?: number;
  initial?: number;
  /**
   * For lists that change what is beside them. The pointer may cross them on
   * its way, so it only chooses by clicking. This is the chosen item.
   */
  chosen?: number;
  /** Where an update took the active item. Each object moves the list once. */
  moved?: { index: number } | null;
  /** With `chosen`: the pointer also chooses by resting this long on an item. */
  restMs?: number;
  autoFocus?: boolean;
  focusId?: string;
  renderItem: (index: number, active: boolean) => ReactNode;
  onActive?: (index: number) => void;
  /** Items that are drawn, for a list that loads little by little. */
  onShow?: (first: number, last: number) => void;
  onSelect: (index: number) => void;
}

const limit = (value: number, max: number) => Math.max(0, Math.min(value, max));

/**
 * List or grid that draws only what can be seen. The active item stays at the
 * same height and the content slides under it, like stations under a needle.
 * The whole list is a single focus stop.
 */
export function VirtualGrid({
  name,
  label,
  count,
  columns = 1,
  rowHeight,
  visibleRows,
  restingRow = 1,
  initial = 0,
  chosen,
  moved = null,
  restMs,
  autoFocus = false,
  focusId,
  renderItem,
  onActive,
  onShow,
  onSelect,
}: Props) {
  const id = useId();
  const rows = Math.ceil(count / columns);
  const lastTop = Math.ceil(Math.max(0, rows - visibleRows));
  const fullRows = Math.floor(visibleRows);
  const rowOf = (index: number) => Math.floor(index / columns);
  const restingTop = (index: number) => limit(rowOf(index) - restingRow, lastTop);
  const [saved, setSaved] = useScreenState(`grid:${name}`, initial);
  const active = limit(saved, count - 1);
  const [wanted, setTop] = useState(() => restingTop(active));
  // The list may have shrunk: the active item is always in sight.
  const lowest = rowOf(active) - fullRows + 1;
  const top = limit(Math.max(limit(wanted, rowOf(active)), lowest), lastTop);

  // The chosen item may move to another row without the user, after an update.
  useEffect(() => {
    if (chosen !== undefined) setSaved(chosen);
  }, [chosen, setSaved]);

  const [followed, setFollowed] = useState(moved);
  if (moved !== followed) {
    setFollowed(moved);
    if (moved) setTop(restingTop(limit(moved.index, count - 1)));
  }
  useEffect(() => {
    if (moved) setSaved(moved.index);
  }, [moved, setSaved]);

  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(resting.current), []);

  const activate = (index: number, nextTop = restingTop(index)) => {
    clearTimeout(resting.current);
    setSaved(index);
    setTop(nextTop);
    if (index !== active || (chosen !== undefined && index !== chosen)) onActive?.(index);
  };

  /** The pointer or the wheel got to an item, perhaps only on the way. */
  const point = (index: number, nextTop: number) => {
    if (chosen === undefined) {
      activate(index, nextTop);
      return;
    }
    clearTimeout(resting.current);
    setSaved(index);
    setTop(nextTop);
    if (restMs !== undefined) resting.current = setTimeout(() => onActive?.(index), restMs);
  };

  const backToChosen = () => {
    clearTimeout(resting.current);
    if (chosen !== undefined && chosen !== active) setSaved(chosen);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const column = active % columns;
    let next: number;
    switch (event.keyCode) {
      case KEY.up:
        next = active - columns;
        break;
      case KEY.down:
        // From a full row to a shorter last one, goes to its last item.
        next = active + columns;
        if (next >= count && rowOf(active) < rows - 1) next = count - 1;
        break;
      case KEY.left:
        next = column > 0 ? active - 1 : -1;
        break;
      case KEY.right:
        next = column < columns - 1 ? active + 1 : count;
        break;
      case KEY.channelUp:
        next = limit(active - columns * fullRows, count - 1);
        break;
      case KEY.channelDown:
        next = limit(active + columns * fullRows, count - 1);
        break;
      case KEY.ok:
        event.preventDefault();
        if (!event.repeat) onSelect(active);
        return;
      default:
        return;
    }
    // At the edge, the arrow leaves the list.
    if (next < 0 || next >= count) return;
    event.preventDefault();
    if (next !== active) activate(next);
  };

  const onWheel = (event: WheelEvent) => {
    const nextTop = limit(top + Math.sign(event.deltaY), lastTop);
    const row = limit(limit(rowOf(active) - nextTop, fullRows - 1) + nextTop, rows - 1);
    const next = limit(row * columns + (active % columns), count - 1);
    point(next, nextTop);
  };

  const first = Math.max(0, top - 1) * columns;
  const last = Math.min(count, (Math.ceil(top + visibleRows) + 1) * columns);
  useEffect(() => {
    if (last > first) onShow?.(first, last - 1);
  }, [onShow, first, last]);
  const items = Array.from({ length: Math.max(0, last - first) }, (_, offset) => {
    const index = first + offset;
    const isActive = index === active;
    return (
      <div
        key={index}
        id={`${id}-${index}`}
        role="option"
        aria-selected={isActive}
        className={isActive ? 'grid__item grid__item--active' : 'grid__item'}
        style={{
          top: rowOf(index) * rowHeight,
          left: `${((index % columns) * 100) / columns}%`,
          width: `${100 / columns}%`,
          height: rowHeight,
        }}
        // The pointer lights the item in place: sliding would run away from it.
        onMouseMove={() => {
          if (!isActive) point(index, top);
        }}
        onClick={() => {
          activate(index, top);
          onSelect(index);
        }}
      >
        {renderItem(index, isActive)}
      </div>
    );
  });

  return (
    <div
      className="grid"
      role="listbox"
      aria-label={label}
      aria-activedescendant={count > 0 ? `${id}-${active}` : undefined}
      tabIndex={0}
      data-autofocus={autoFocus ? '' : undefined}
      data-focus-id={focusId ?? name}
      style={{ height: visibleRows * rowHeight }}
      onKeyDown={onKeyDown}
      onWheel={onWheel}
      onBlur={backToChosen}
      onMouseLeave={backToChosen}
    >
      <div className="grid__track" style={{ transform: `translateY(${-top * rowHeight}px)` }}>
        {items}
      </div>
    </div>
  );
}
