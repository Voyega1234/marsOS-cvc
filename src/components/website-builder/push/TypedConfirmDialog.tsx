"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "../shared";
import { typedMatches } from "./push-logic";

/** A destructive action that needs a typed word (FORCE, CANCEL, ROLLBACK or the project name). */
export default function TypedConfirmDialog({ open, onOpenChange, title, description, word, confirmLabel, busy, onConfirm, children }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: ReactNode;
  word: string;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState("");
  useEffect(() => { if (!open) setTyped(""); }, [open]);
  const ok = typedMatches(typed, word);
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <Field label={<>พิมพ์ <span className="font-mono font-semibold">{word}</span> เพื่อยืนยัน</>}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={busy} />
        </Field>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ปิด</Button>
          <Button type="button" variant="destructive" disabled={busy || !ok} onClick={onConfirm}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
