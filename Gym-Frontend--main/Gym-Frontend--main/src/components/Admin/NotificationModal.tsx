import React, { useRef } from 'react';
import { Loader2 } from 'lucide-react';
import { User } from '../../types/user';
import { getDaysLeft, realEmail } from '../../utils/helpers';
import SheetDialog from './SheetDialog';

/**
 * Send one member a reminder about their membership: by email (when they have a real address)
 * and on WhatsApp (when they have a phone and the gym has WhatsApp set up). Every
 * reminder carries a link to renew online.
 */
interface NotificationModalProps {
  user: User | null;
  isOpen: boolean;
  isNotifying: boolean;
  onClose: () => void;
  onSendNotification: (userId: string, email: string, name: string) => void;
}

const longDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
};

const NotificationModal: React.FC<NotificationModalProps> = ({ user, isOpen, isNotifying, onClose, onSendNotification }) => {
  const sendBtn = useRef<HTMLButtonElement>(null);
  if (!isOpen || !user) return null;

  const left = getDaysLeft(user.endDate);
  const ended = left < 0;
  const when = ended
    ? `Their membership ended ${-left === 1 ? 'yesterday' : `${-left} days ago`}, on ${longDate(user.endDate)}.`
    : left === 0 ? `Their membership ends today, ${longDate(user.endDate)}.`
    : `Their membership ends in ${left} ${left === 1 ? 'day' : 'days'}, on ${longDate(user.endDate)}.`;
  const email = realEmail(user.email);
  const canSend = Boolean(email || user.phone);

  return (
    <SheetDialog
      title={ended ? `Remind ${user.name} to renew?` : `Remind ${user.name} their membership ends soon?`}
      onRequestClose={onClose}
      initialFocusRef={canSend ? sendBtn : undefined}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-outline min-h-11 px-4">Cancel</button>
          {canSend && (
            <button ref={sendBtn} type="button" aria-disabled={isNotifying}
              onClick={() => { if (!isNotifying) onSendNotification(user._id, user.email, user.name); }}
              className="btn-primary min-h-11 px-5 aria-disabled:opacity-60">
              {isNotifying && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {isNotifying ? 'Sending…' : 'Send reminder'}
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4 text-[14px] text-slate-700">
        <p>{when} The message includes a link to renew online, which works for 7 days.</p>
        <div className="space-y-1 border-t border-slate-200 pt-3">
          <p className="font-semibold text-slate-900">It’s sent</p>
          {email
            ? <p>by email to <span className="text-slate-900">{email}</span></p>
            : <p className="text-slate-500">not by email: there’s no email on file</p>}
          {user.phone
            ? <p>on WhatsApp to <span className="font-mono text-slate-900">{user.phone}</span>, if WhatsApp is set up for the gym</p>
            : <p className="text-slate-500">not on WhatsApp: there’s no phone number on file</p>}
        </div>
        {!canSend && <p role="alert" className="border-l-2 border-amber-500 pl-3 text-slate-800">Add an email or phone number on their page to send reminders.</p>}
      </div>
    </SheetDialog>
  );
};

export default React.memo(NotificationModal);
