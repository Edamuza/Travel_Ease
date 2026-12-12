import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { Pencil, Trash2, Wallet } from "lucide-react";

// The planner's “more” menu: glass that grows out of its button. Labels lead
// and icons trail, as in a system menu; Delete sits apart, in the danger colour.
// It lists only what this Traveler may do to the trip.
export function TripMenu({
  offline,
  canRename,
  canDelete,
  onRename,
  onBudget,
  onDelete,
  onClose,
}: {
  offline: boolean;
  canRename: boolean;
  canDelete: boolean;
  onRename: () => void;
  onBudget: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const note = useId();
  const items = () =>
    Array.from(
      menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
  useEffect(() => {
    items()[0]?.focus();
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const move = (index: number) => {
      e.preventDefault();
      list[(index + list.length) % list.length]?.focus();
    };
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(list.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      onClose();
    }
  }

  // Offline, these stay where VoiceOver and the arrow keys can reach them,
  // read as dimmed and say why; the disabled attribute would hide them.
  const online = (run: () => void) => ({
    "aria-disabled": offline || undefined,
    "aria-describedby": offline ? note : undefined,
    onClick: offline ? undefined : run,
  });

  return (
    <>
      <div className="te-menu-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div
        ref={menu}
        className="te-menu te-glass"
        role="menu"
        aria-label="Trip options"
        onKeyDown={onKeyDown}
      >
        {canRename && (
          <button type="button" role="menuitem" {...online(onRename)}>
            Rename
            <Pencil aria-hidden="true" />
          </button>
        )}
        <button type="button" role="menuitem" onClick={onBudget}>
          Budget and party size
          <Wallet aria-hidden="true" />
        </button>
        {canDelete && (
          <>
            <hr />
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              {...online(onDelete)}
            >
              Delete trip
              <Trash2 aria-hidden="true" />
            </button>
          </>
        )}
        {offline && canRename && (
          <small id={note}>
            {canDelete
              ? "Rename and Delete need a connection."
              : "Rename needs a connection."}
          </small>
        )}
      </div>
    </>
  );
}
