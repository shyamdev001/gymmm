import React, { useRef } from 'react';
import { User } from '../../types/user';
import { getDaysLeft, realEmail } from '../../utils/helpers';
import { Mail, MessageCircle } from 'lucide-react';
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
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="btn-outline min-h-11 px-4">Cancel</button>
          {canSend && (
            <button ref={sendBtn} type="button" aria-disabled={isNotifying}
              onClick={() => { if (!isNotifying) onSendNotification(user._id, user.email, user.name); }}
              className="btn-primary inline-flex min-h-11 items-center gap-2 px-5 aria-disabled:opacity-60">
              {isNotifying && <span className="btn-spinner" aria-hidden="true" />}
              {isNotifying ? 'Sending…' : 'Send reminder'}
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4 text-[14px] text-slate-700">
        <p>{when} The message includes a link to renew online, which works for 7 days.</p>
        <div>
          <p className="desk-label">It’s sent</p>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-[12px] border border-slate-200">
            <li className="flex items-start gap-3 px-4 py-3">
              <span aria-hidden="true" className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${email ? 'bg-brand-500/10 text-brand-700' : 'bg-slate-100 text-slate-400'}`}><Mail size={15} /></span>
              {email
                ? <p>by email to <span className="font-semibold text-slate-900">{email}</span></p>
                : <p className="text-slate-500">not by email: there’s no email on file</p>}
            </li>
            <li className="flex items-start gap-3 px-4 py-3">
              <span aria-hidden="true" className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${user.phone ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-400'}`}><MessageCircle size={15} /></span>
              {user.phone
                ? <p>on WhatsApp to <span className="font-semibold tabular-nums text-slate-900">{user.phone}</span>, if WhatsApp is set up for the gym</p>
                : <p className="text-slate-500">not on WhatsApp: there’s no phone number on file</p>}
            </li>
          </ul>
        </div>
        {!canSend && <p role="alert" className="desk-note is-warn text-slate-800">Add an email or phone number on their page to send reminders.</p>}
      </div>
    </SheetDialog>
  );
};

export default React.memo(NotificationModal);
