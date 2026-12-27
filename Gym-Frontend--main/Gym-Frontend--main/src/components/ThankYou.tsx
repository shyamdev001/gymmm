import React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle, ArrowRight } from 'lucide-react';

const ThankYou: React.FC = () => {
  return (
    <div className="max-w-2xl mx-auto rounded-xl bg-white border border-slate-200 p-8 sm:p-10 text-center text-slate-900">
      <div className="mx-auto flex items-center justify-center h-14 w-14 rounded-full bg-emerald-500/15 border border-emerald-500/30 mb-6">
        <CheckCircle className="h-7 w-7 text-emerald-400" />
      </div>
      <h2 className="font-display text-3xl sm:text-4xl font-medium tracking-[-0.03em] mb-3 text-slate-900 ">
        Registration Submitted
      </h2>
      <p className="text-slate-600 text-sm sm:text-base mb-8 leading-relaxed">
        Your membership application has been received cleanly. Please check your email for your next steps and confirmation receipt.
      </p>
      <Link
        to="/"
        className="press-effect bg-brand-500 hover:bg-brand-hover text-brand-contrast px-7 py-3 rounded-lg font-bold text-sm inline-flex items-center gap-2 transition-colors"
      >
        <span>Return Home</span>
        <ArrowRight size={16} />
      </Link>
    </div>
  );
};

export default ThankYou;
