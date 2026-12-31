import React, { useRef } from 'react';
import { Printer } from 'lucide-react';
import { User } from '../../types/user';
import { getPlanLabel, latestPaidOrPendingEntry } from '../../utils/helpers';
import { useBrand } from '../../hooks/useBrand';
import SheetDialog from './SheetDialog';

/**
 * An 80mm slip for a thermal printer: the member's latest payment as it is on record.
 * Everything printed comes from the gym's own Gym info and the payment entry itself, and an
 * unpaid entry says so. The slip has its own stylesheet (black on white, fixed sizes) so it
 * looks the same in the dark app, in the preview, and on paper.
 */
interface ThermalReceiptModalProps {
  user: User | null;
  onClose: () => void;
}

const MODE_TEXT: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online', razorpay: 'Online', bank: 'Bank transfer' };

const IST_DAY: Intl.DateTimeFormatOptions = { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' };
const day = (d?: string | Date | null) => {
  const t = d ? new Date(d) : null;
  return t && !Number.isNaN(t.getTime()) ? new Intl.DateTimeFormat('en-GB', IST_DAY).format(t) : '';
};
const nowText = () => new Intl.DateTimeFormat('en-GB', { ...IST_DAY, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date());

const SLIP_CSS = `
#thermal-receipt-content{width:72mm;box-sizing:border-box;padding:4mm 3mm;background:#fff;color:#000;
  font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}
#thermal-receipt-content *{color:#000;background:transparent;margin:0;}
#thermal-receipt-content .rs-head{text-align:center;padding-bottom:2.5mm;border-bottom:1px solid #000;}
#thermal-receipt-content .rs-name{font:700 15px/1.2 system-ui,sans-serif;}
#thermal-receipt-content .rs-small{font-size:10px;white-space:pre-line;}
#thermal-receipt-content .rs-title{font-weight:700;letter-spacing:.04em;margin-top:2mm;}
#thermal-receipt-content .rs-block{padding:2.5mm 0;border-bottom:1px dashed #000;}
#thermal-receipt-content .rs-row{display:flex;justify-content:space-between;gap:3mm;}
#thermal-receipt-content .rs-row span:last-child{text-align:right;overflow-wrap:anywhere;}
#thermal-receipt-content .rs-total{display:flex;justify-content:space-between;align-items:baseline;font-weight:700;font-size:13px;padding-top:1.5mm;}
#thermal-receipt-content .rs-due{margin-top:2mm;padding:1.5mm;border:1px solid #000;text-align:center;font-weight:700;}
#thermal-receipt-content .rs-foot{text-align:center;padding-top:2.5mm;font-size:10px;}
`;
// No @page size: thermal drivers set the roll width themselves, and "80mm auto" isn't valid CSS anyway
const PAGE_CSS = '@page{margin:2mm;}html,body{margin:0;background:#fff;}body{display:flex;justify-content:center;}';

const ThermalReceiptModal: React.FC<ThermalReceiptModalProps> = ({ user, onClose }) => {
  const brand = useBrand();
  const printRef = useRef<HTMLDivElement>(null);
  const printBtn = useRef<HTMLButtonElement>(null);
  const printing = useRef(false);

  if (!user) return null;

  const entry = latestPaidOrPendingEntry(user.membershipHistory);
  const isPaid = entry?.paymentStatus === 'confirmed';
  // Same number as the PDF receipt, so Verify Receipt can look it up
  const receiptNo = `RCP-${String(user._id).slice(-8).toUpperCase()}`;
  const amount = entry ? `₹${Number(entry.amount || 0).toLocaleString('en-IN')}` : '';
  const plan = entry?.plan || user.plan;
  const mode = entry ? (MODE_TEXT[String(entry.paymentMode || '').toLowerCase()] || entry.paymentMode || '') : '';
  const paidDay = entry ? day(entry.paidAt || entry.date) : '';
  // The member's current period is only this payment's if it starts on this payment's start day
  const samePeriod = entry && day(entry.date) && day(entry.date) === day(user.startDate);
  const validity = samePeriod ? [day(user.startDate), day(user.endDate)].filter(Boolean).join(' to ') : '';
  const startsOn = !samePeriod && entry ? day(entry.date) : '';

  const print = () => {
    const el = printRef.current;
    if (!el || printing.current) return;
    printing.current = true;
    const copy = el.cloneNode(true) as HTMLElement;
    const stamp = copy.querySelector('[data-printed]');
    if (stamp) stamp.textContent = nowText(); // the time it is actually printed
    // A hidden frame holding only the slip, so the admin page itself isn't printed
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    if (!doc || !frame.contentWindow) { frame.remove(); printing.current = false; return; }
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${receiptNo}</title><style>${PAGE_CSS}${SLIP_CSS}</style></head><body>${copy.outerHTML}</body></html>`);
    doc.close();
    const win = frame.contentWindow;
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      printing.current = false;
      // A short wait: some browsers fire afterprint before the job has been handed over
      setTimeout(() => frame.remove(), 2000);
      printBtn.current?.focus();
    };
    win.addEventListener('afterprint', done, { once: true });
    setTimeout(() => {
      win.focus();
      win.print();
      setTimeout(done, 60_000); // some browsers never fire afterprint
    }, 100);
  };

  return (
    <SheetDialog
      title="Receipt slip"
      subtitle={`${user.name} · for an 80mm receipt printer`}
      onRequestClose={onClose}
      initialFocusRef={entry ? printBtn : undefined}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="btn-outline min-h-11 px-4">Close</button>
          {entry && (
            <button ref={printBtn} type="button" onClick={print} className="btn-primary press inline-flex min-h-11 items-center gap-2 px-5">
              <Printer size={16} aria-hidden="true" /> Print
            </button>
          )}
        </div>
      }
    >
      {!entry ? (
        <p className="desk-note is-warn text-[14px] text-slate-800">
          There is no payment on record for {user.name}, so there is nothing to print. Record the payment on their page first.
        </p>
      ) : (
        <div className="space-y-2">
        <p className="desk-help !mt-0">This is how the slip prints. Check the printer is on and set to 80mm paper.</p>
        <div className="flex justify-center rounded-[12px] border border-slate-200 bg-slate-100 py-5">
          <style>{SLIP_CSS}</style>
          <div ref={printRef} id="thermal-receipt-content" className="shadow-[0_1px_2px_rgb(0_0_0/.06),0_8px_24px_-8px_rgb(0_0_0/.18)]">
            <div className="rs-head">
              <p className="rs-name">{brand.name}</p>
              {brand.address && <p className="rs-small">{brand.address}</p>}
              {brand.phone && <p className="rs-small">Phone {brand.phone}</p>}
              <p className="rs-title">{isPaid ? 'MEMBERSHIP RECEIPT' : 'PAYMENT DUE'}</p>
            </div>

            <div className="rs-block">
              <div className="rs-row"><span>{isPaid ? 'Receipt no.' : 'Member ref.'}</span><span>{receiptNo}</span></div>
              {isPaid && paidDay && <div className="rs-row"><span>Paid on</span><span>{paidDay}</span></div>}
              <div className="rs-row"><span>Printed</span><span data-printed>{nowText()}</span></div>
            </div>

            <div className="rs-block">
              <div className="rs-row"><span>Member</span><span>{user.name}</span></div>
              {user.phone && <div className="rs-row"><span>Phone</span><span>{user.phone}</span></div>}
              <div className="rs-row"><span>Plan</span><span>{getPlanLabel(plan)}</span></div>
              {isPaid && validity && <div className="rs-row"><span>Valid</span><span>{validity}</span></div>}
              {startsOn && <div className="rs-row"><span>Starts</span><span>{startsOn}</span></div>}
            </div>

            <div className="rs-block">
              <div className="rs-row"><span>{entry.type === 'renewal' ? 'Renewal' : 'Joining'}, {getPlanLabel(plan)}</span><span>{amount}</span></div>
              <div className="rs-total"><span>{isPaid ? 'Total' : 'Amount due'}</span><span>{amount}</span></div>
              {isPaid
                ? mode && <div className="rs-row"><span>Paid by</span><span>{mode}</span></div>
                : <p className="rs-due">Not paid yet</p>}
            </div>

            <div className="rs-foot">
              <p>Thank you, {user.name.split(/\s+/)[0]}.</p>
              <p>{brand.name}</p>
            </div>
          </div>
        </div>
        </div>
      )}
    </SheetDialog>
  );
};

export default ThermalReceiptModal;
