"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

type Flash = (message: string, undo?: () => void | Promise<void>) => void;
const Ctx = createContext<Flash>(() => {});
export const useToast = () => useContext(Ctx);

/** Design `.toast`, with Undo for 8 seconds when the action can be undone, 3.2 seconds otherwise. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string>("");
  const undoRef = useRef<(() => void | Promise<void>) | null>(null);
  const [hasUndo, setHasUndo] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = useCallback<Flash>((m, undo) => {
    undoRef.current = undo ?? null;
    setHasUndo(!!undo);
    setMsg(m);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { undoRef.current = null; setMsg(""); setHasUndo(false); }, undo ? 8000 : 3200);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return (
    <Ctx.Provider value={flash}>
      {children}
      <div aria-live="polite">
        {msg && (
          <div className="toast">
            {msg}
            {hasUndo && (
              <button className="btn lime sm" type="button" onClick={async () => {
                const f = undoRef.current; undoRef.current = null;
                if (f) await f();
                flash("Undone");
              }}>Undo</button>
            )}
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}
