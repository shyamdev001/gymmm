import React from 'react';
import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';

/** A thank-you page opened directly, without sending anything first */
const NothingSubmitted: React.FC<{ what: string; actionTo: string; actionLabel: string }> = ({ what, actionTo, actionLabel }) => (
  <div className="site-card enter mx-auto max-w-xl p-8 text-center text-slate-900 sm:p-10">
    <span className="site-mark is-mute mx-auto"><Inbox size={24} aria-hidden="true" /></span>
    <h1 className="mt-5 text-[26px] font-bold tracking-[-0.02em] sm:text-[30px]">Nothing to show here</h1>
    <p className="mx-auto mt-2 max-w-sm text-[15.5px] leading-relaxed text-slate-600">
      This page appears after you send {what}. We have nothing from you yet.
    </p>
    <div className="mt-7 flex flex-col justify-center gap-2.5 sm:flex-row">
      <Link to={actionTo} className="site-btn site-btn-primary">{actionLabel}</Link>
      <Link to="/" className="site-btn site-btn-line">Go to the home page</Link>
    </div>
  </div>
);

export default NothingSubmitted;
