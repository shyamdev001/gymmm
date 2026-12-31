import React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { useSEO } from '../hooks/useSEO';
import { useCameFromSubmit } from '../hooks/useCameFromSubmit';
import { useJoinPath } from '../hooks/useFeatures';
import { useBrand } from '../hooks/useBrand';
import NothingSubmitted from './NothingSubmitted';

const ThankYou: React.FC = () => {
  useSEO({ canonicalPath: '/thank-you' });
  const submitted = useCameFromSubmit();
  const joinPath = useJoinPath();
  const brand = useBrand();
  if (!submitted) {
    return <NothingSubmitted what="a membership form" actionTo={joinPath} actionLabel={joinPath === '/join' ? 'Join the gym' : 'Contact us'} />;
  }
  return (
    <div className="site-card enter mx-auto max-w-xl p-8 text-slate-900 sm:p-10">
      <span className="site-mark"><CheckCircle2 size={26} aria-hidden="true" /></span>
      <h2 className="mt-5 text-[26px] font-bold tracking-[-0.02em] sm:text-[30px]">Registration submitted</h2>
      <p className="mt-2 text-[15.5px] leading-relaxed text-slate-600">
        We've received your application. Please check your email for your next steps and confirmation receipt.
      </p>
      <ol className="mt-6 space-y-3 border-t border-slate-200 pt-5 text-[15px]">
        <li className="flex gap-3"><span className="chip chip-ok shrink-0">Done</span><span>Your details reached {brand.name}.</span></li>
        <li className="flex gap-3"><span className="chip chip-mute shrink-0">Next</span><span>If you chose cash, pay at the front desk. The desk then confirms your membership.</span></li>
        <li className="flex gap-3"><span className="chip chip-mute shrink-0">Then</span><span>Open the member app to see your plan and check in at the gym.</span></li>
      </ol>
      <div className="mt-7 flex flex-col gap-2.5 sm:flex-row">
        <Link to="/member" className="site-btn site-btn-primary">Open the member app</Link>
        <Link to="/" className="site-btn site-btn-line">Return home</Link>
      </div>
    </div>
  );
};

export default ThankYou;
