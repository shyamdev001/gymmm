import React from 'react';
import { CheckCircle2, Clock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useBrand } from '../hooks/useBrand';
import { useSEO } from '../hooks/useSEO';
import { useCameFromSubmit } from '../hooks/useCameFromSubmit';
import NothingSubmitted from './NothingSubmitted';

const ThankYouPage: React.FC = () => {
  const brand = useBrand();
  useSEO({ canonicalPath: '/renewal-thank-you' });
  const submitted = useCameFromSubmit();
  if (!submitted) {
    return <NothingSubmitted what="a renewal" actionTo="/member" actionLabel="Open the member app" />;
  }
  return (
    <div className="site-card enter mx-auto max-w-xl p-8 text-slate-900 sm:p-10">
      <span className="site-mark"><CheckCircle2 size={26} aria-hidden="true" /></span>
      <h2 className="mt-5 text-[26px] font-bold tracking-[-0.02em] sm:text-[30px]">Thank you for renewing</h2>
      <p className="mt-2 text-[15.5px] leading-relaxed text-slate-600">
        Your membership renewal request has been submitted. Our team will confirm and activate your plan shortly.
      </p>

      <div className="site-note site-note-warn mt-6">
        <Clock size={18} aria-hidden="true" />
        <p>Your extended validity goes live as soon as payment is verified by the desk team.</p>
      </div>

      <h3 className="mt-7 text-[16px] font-semibold">What happens next</h3>
      <ol className="mt-3 space-y-3 text-[15px] text-slate-700">
        <li className="flex gap-3"><span className="chip chip-mute shrink-0 tabular-nums">1</span><span>Complete your payment via your chosen method</span></li>
        <li className="flex gap-3"><span className="chip chip-mute shrink-0 tabular-nums">2</span><span>Our desk confirms payment receipt</span></li>
        <li className="flex gap-3"><span className="chip chip-mute shrink-0 tabular-nums">3</span><span>You get an email, and your member pass shows the new end date</span></li>
      </ol>

      <div className="mt-8 flex flex-col gap-2.5 sm:flex-row">
        <Link to="/member" className="site-btn site-btn-primary">Open the member app</Link>
        <Link to="/" className="site-btn site-btn-line">Return to home</Link>
        {brand.email && (
          <a href={`mailto:${brand.email}`} className="site-btn site-btn-line">Contact support</a>
        )}
      </div>
    </div>
  );
};

export default ThankYouPage;
