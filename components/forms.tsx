"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useRef, useTransition, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionResult } from "@/lib/constants";
import { btnPrimary, btnSecondary } from "./ui";

const PendingContext = createContext(false);

export function SubmitButton({
  children,
  className = btnPrimary,
  pendingText,
}: {
  children: ReactNode;
  className?: string;
  pendingText?: string;
}) {
  const { pending: formPending } = useFormStatus();
  const ctxPending = useContext(PendingContext);
  const pending = formPending || ctxPending;
  return (
    <button type="submit" disabled={pending} className={className}>
      {pending ? (pendingText ?? "Working…") : children}
    </button>
  );
}

export function Message({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  return (
    <p
      role="status"
      className={`rounded-md px-3 py-2 text-sm ${result.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}
    >
      {result.message}
    </p>
  );
}

/**
 * A form bound to a server action that returns an ActionResult, showing the message.
 * Inputs are kept when the action fails (React would otherwise reset the form).
 */
export function ActionForm({
  action,
  children,
  className = "space-y-4",
  resetOnSuccess = false,
  onResult,
}: {
  action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  /** Called after each submit with the action's result */
  onResult?: (result: ActionResult) => void;
}) {
  const [state, formAction, pending] = useActionState(
    async (prev: ActionResult | null, fd: FormData) => action(prev, fd),
    null,
  );
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnSuccess && state?.ok) ref.current?.reset();
    if (state) onResult?.(state);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per new result only
  }, [state]);
  return (
    <PendingContext value={pending}>
      <form
        ref={ref}
        className={className}
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => formAction(fd));
        }}
      >
        {children}
        <Message result={state} />
      </form>
    </PendingContext>
  );
}

/** Button that runs a no-arg server action returning an ActionResult and shows the outcome. */
export function RunButton({
  action,
  children,
  className = btnSecondary,
}: {
  action: () => Promise<ActionResult>;
  children: ReactNode;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(async () => action(), null);
  return (
    <form action={formAction} className="space-y-2">
      <button type="submit" disabled={pending} className={className}>
        {pending ? "Running…" : children}
      </button>
      <Message result={state} />
    </form>
  );
}

/** Button that asks for confirmation before calling a server action. */
export function ConfirmButton({
  action,
  confirm,
  children,
  className = btnSecondary,
}: {
  action: () => Promise<void>;
  confirm?: string;
  children: ReactNode;
  className?: string;
}) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className={className}
      onClick={() => {
        if (confirm && !window.confirm(confirm)) return;
        start(() => action());
      }}
    >
      {pending ? "…" : children}
    </button>
  );
}
