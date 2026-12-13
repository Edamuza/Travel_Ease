import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CircleAlert, Undo2, X } from "lucide-react";
import { useRenamePlan } from "../hooks/data";
import { isOfflineError } from "./Offline";
import {
  dismissTripDeletionError,
  holdTripDeletion,
  resumeTripDeletion,
  undoTripDeletion,
  useTripDeletion,
} from "../hooks/tripDeletion";

const TRIP_NAME_MAX = 200;

// Glass over a scrim in the top layer. The confirmation rises from the thumb
// edge; a sheet with a text field hangs from the top, clear of the keyboard.
function Modal({
  role = "dialog",
  placement = "bottom",
  labelledBy,
  describedBy,
  locked = false,
  onClose,
  restore,
  children,
}: {
  role?: "dialog" | "alertdialog";
  placement?: "bottom" | "top";
  labelledBy: string;
  describedBy?: string;
  /** A request is in flight: ignore Escape and taps on the scrim. */
  locked?: boolean;
  onClose: () => void;
  /** Where focus goes once the sheet is gone. */
  restore?: () => HTMLElement | null | undefined;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const target = useRef(restore);
  useEffect(() => {
    target.current = restore;
  });
  useEffect(() => {
    const dialog = panel.current;
    if (!dialog) return;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute("open", "");
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      dialog.close?.();
      target.current?.()?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={panel}
      className="te-modal"
      data-placement={placement}
      role={role}
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        if (!locked) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !locked) onClose();
      }}
    >
      <div className="te-modal-card te-glass">{children}</div>
    </dialog>
  );
}

export function DeleteTripSheet({
  title,
  onCancel,
  onConfirm,
  restore,
}: {
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
  restore?: () => HTMLElement | null | undefined;
}) {
  const id = useId();
  return (
    <Modal
      role="alertdialog"
      labelledBy={`${id}-title`}
      describedBy={`${id}-detail`}
      onClose={onCancel}
      restore={restore}
    >
      <h2 id={`${id}-title`}>Delete “{title}”?</h2>
      <p id={`${id}-detail`}>This removes all its stops.</p>
      <div className="te-modal-actions">
        <button type="button" className="te-modal-danger" onClick={onConfirm}>
          Delete trip
        </button>
        <button
          type="button"
          className="te-modal-cancel"
          data-autofocus
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </Modal>
  );
}

export function RenameTripSheet({
  planId,
  title,
  onClose,
  onRenamed,
  restore,
}: {
  planId: number;
  title: string;
  onClose: () => void;
  onRenamed?: (name: string) => void;
  restore?: () => HTMLElement | null | undefined;
}) {
  const id = useId();
  const rename = useRenamePlan(planId);
  const [value, setValue] = useState(title);
  const [checked, setChecked] = useState(false);
  const name = value.trim();
  const problem = !name
    ? "Enter a name for this trip."
    : name.length > TRIP_NAME_MAX
      ? `Shorten the name to ${TRIP_NAME_MAX} characters or fewer.`
      : null;
  const invalid = checked && !!problem;
  const nearLimit = name.length > TRIP_NAME_MAX - 20;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (rename.isPending) return;
    setChecked(true);
    if (problem) {
      e.currentTarget.querySelector("input")?.focus();
      return;
    }
    if (name === title) return onClose();
    rename.mutate(name, {
      onSuccess: () => {
        onRenamed?.(name);
        onClose();
      },
    });
  }

  return (
    <Modal
      placement="top"
      labelledBy={`${id}-title`}
      locked={rename.isPending}
      onClose={onClose}
      restore={restore}
    >
      <form className="te-rename" noValidate onSubmit={submit}>
        <h2 id={`${id}-title`}>Rename trip</h2>
        <label htmlFor={`${id}-name`}>Trip name</label>
        <input
          id={`${id}-name`}
          data-autofocus
          type="text"
          value={value}
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="done"
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-note`}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setValue(e.target.value);
            if (rename.isError) rename.reset();
          }}
        />
        <div id={`${id}-note`} className="te-rename-note">
          {invalid ? (
            <p role="alert">
              <CircleAlert aria-hidden="true" />
              {problem}
            </p>
          ) : rename.isError ? (
            <p role="alert">
              <CircleAlert aria-hidden="true" />
              {isOfflineError(rename.error)
                ? "Renaming a trip needs a connection."
                : "Couldn’t rename this trip. Check your connection and try again."}
            </p>
          ) : null}
          {nearLimit && (
            <small data-over={name.length > TRIP_NAME_MAX || undefined}>
              {name.length} of {TRIP_NAME_MAX}
            </small>
          )}
        </div>
        <div className="te-modal-actions is-paired">
          <button
            type="button"
            className="te-modal-cancel"
            disabled={rename.isPending}
            onClick={onClose}
          >
            Cancel
          </button>
          <button type="submit" className="te-primary" disabled={rename.isPending}>
            {rename.isPending ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// Mounted beside the tab bar so the Undo window follows the Traveler from the
// planner back to Trips. The live region exists before anything is announced.
export function TripToast() {
  const { undo, failed } = useTripDeletion();
  // Undo cannot wait, so it goes first. A failure keeps its place behind it,
  // and its time on screen starts when it is shown.
  const error = undo ? undefined : failed[0];
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(dismissTripDeletionError, 7000);
    return () => clearTimeout(timer);
  }, [error]);
  return (
    <div className="te-toasts" role="status">
      {undo ? (
        <div className="te-toast te-glass" key={undo.id}>
          <span>Deleted “{undo.title}”</span>
          <button
            type="button"
            onClick={undoTripDeletion}
            onFocus={holdTripDeletion}
            onBlur={resumeTripDeletion}
          >
            <Undo2 aria-hidden="true" />
            Undo
          </button>
        </div>
      ) : error ? (
        <div className="te-toast te-glass is-error" key={`failed-${error.id}`}>
          <CircleAlert aria-hidden="true" />
          <span>Couldn’t delete “{error.title}”. It’s back in Trips.</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={dismissTripDeletionError}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
