import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import SheetDialog from './SheetDialog';

/**
 * The admin's two standing confirmations, on the shared dialog (focus moves in, Escape and
 * the backdrop cancel, Tab stays inside, focus returns to the button that opened it).
 */

export interface ConfirmActionState {
  visible: boolean;
  action: 'approve' | 'delete' | null;
  userId: string | null;
  /** The member's name, for the question */
  name: string;
}

interface LogoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export const LogoutModal: React.FC<LogoutModalProps> = ({ isOpen, onClose, onConfirm }) => {
  const signOut = useRef<HTMLButtonElement>(null);
  if (!isOpen) return null;
  return (
    <SheetDialog
      title="Sign out?"
      onRequestClose={onClose}
      initialFocusRef={signOut}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="btn-outline min-h-11 px-4">Cancel</button>
          <button ref={signOut} type="button" onClick={onConfirm} className="btn-primary min-h-11 px-5">Sign out</button>
        </div>
      }
    >
      <p className="text-[14px] text-slate-700">You’ll need your email and password to sign in again on this device.</p>
    </SheetDialog>
  );
};

interface ConfirmActionPopupProps {
  confirmAction: ConfirmActionState;
  onCancel: () => void;
  onProceed: (deleteReason?: 'left' | 'mistake') => void;
}

const REASONS: { value: 'left' | 'mistake'; label: string; note: string }[] = [
  { value: 'left', label: 'They left the gym', note: 'What they paid stays in revenue and reports.' },
  { value: 'mistake', label: 'Added by mistake, or a duplicate', note: 'What they paid is taken out of revenue and reports.' },
];

export const ConfirmActionPopup: React.FC<ConfirmActionPopupProps> = ({ confirmAction, onCancel, onProceed }) => {
  const uid = useId();
  const [reason, setReason] = useState<'left' | 'mistake'>('left');
  const cancelBtn = useRef<HTMLButtonElement>(null);

  // A fresh question each time it opens
  useEffect(() => {
    if (confirmAction.visible) setReason('left');
  }, [confirmAction.visible, confirmAction.userId]);

  if (!confirmAction.visible || !confirmAction.action) return null;
  const who = confirmAction.name || 'this member';

  if (confirmAction.action === 'approve') {
    return (
      <SheetDialog
        title={`Mark ${who}’s payment as received?`}
        onRequestClose={onCancel}
        initialFocusRef={cancelBtn}
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button ref={cancelBtn} type="button" onClick={onCancel} className="btn-outline min-h-11 px-4">Cancel</button>
            {/* Focus starts on Cancel: a held or repeated Enter must not mark money received */}
            <button type="button" onClick={() => onProceed(undefined)} className="btn-primary min-h-11 px-5">Payment received</button>
          </div>
        }
      >
        <p className="text-[14px] text-slate-700">Only do this once the money is with you. Their membership becomes active and the payment counts in revenue.</p>
      </SheetDialog>
    );
  }

  return (
    <SheetDialog
      title={`Delete ${who}?`}
      onRequestClose={onCancel}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onCancel} className="btn-outline min-h-11 px-4">Cancel</button>
          <button type="button" onClick={() => onProceed(reason)} className="btn-danger min-h-11 px-5">Delete member</button>
        </div>
      }
    >
      <div className="space-y-4 text-[14px]">
        <p className="desk-danger-note">
          <AlertTriangle size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>They’re removed from your members and their photo is deleted. This can’t be undone.</span>
        </p>
        <fieldset className="space-y-2">
          <legend className="mb-1 font-semibold text-slate-900">Why are they being deleted?</legend>
          {REASONS.map((r) => (
            <label key={r.value}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border border-slate-200 px-3 py-2.5 transition-colors hover:bg-slate-50 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-500/5 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-600">
              <input type="radio" name={`${uid}-reason`} value={r.value} checked={reason === r.value}
                onChange={() => setReason(r.value)} aria-labelledby={`${uid}-${r.value}-label`} aria-describedby={`${uid}-${r.value}`}
                className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--brand-600))] !outline-none" />
              <span>
                <span id={`${uid}-${r.value}-label`} className="block font-semibold text-slate-900">{r.label}</span>
                <span id={`${uid}-${r.value}`} className="block text-[13px] text-slate-500">{r.note}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </div>
    </SheetDialog>
  );
};
