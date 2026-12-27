import React from 'react';
import { CheckCircle, ArrowRight, AlertTriangle, Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useBrand } from '../hooks/useBrand';

const ThankYouPage: React.FC = () => {
  const brand = useBrand();
  return (
    <div className="min-h-[75vh] py-10 px-4 sm:px-6 flex items-center">
      <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-xl overflow-hidden w-full">
        <div className="px-6 sm:px-10 py-12 text-center">
          <div className="mx-auto flex items-center justify-center h-14 w-14 rounded-full bg-emerald-500/15 border border-emerald-500/30 mb-6">
            <CheckCircle className="h-7 w-7 text-emerald-400" />
          </div>

          <h2 className="font-display text-3xl sm:text-4xl font-medium tracking-[-0.03em] text-slate-900 mb-3 ">
            Thank You for Renewing
          </h2>

          <p className="text-sm sm:text-base text-slate-600 mb-8 leading-relaxed">
            Your membership renewal request has been submitted. Our team will confirm and activate your plan shortly.
          </p>

          <div className="bg-brand-500/10 border border-brand-500/30 rounded-lg p-4 mb-6 text-left flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-brand-400 shrink-0 mt-0.5" />
            <p className="text-sm text-slate-800">
              Your extended validity goes live as soon as payment is verified by the desk team.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 mb-8 text-left">
            <h3 className="font-display text-lg font-medium text-slate-900 mb-4 ">
              What Happens Next
            </h3>
            <ul className="space-y-3 text-sm text-slate-700">
              <li className="flex items-start gap-2.5">
                <Check className="h-4 w-4 text-emerald-400 mt-1 shrink-0" />
                <span>Complete your payment via your chosen method</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="h-4 w-4 text-emerald-400 mt-1 shrink-0" />
                <span>Our desk confirms payment receipt</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="h-4 w-4 text-emerald-400 mt-1 shrink-0" />
                <span>Receive instant email &amp; updated Member QR pass validity</span>
              </li>
            </ul>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link
              to="/"
              className="press-effect inline-flex items-center justify-center px-6 py-3 rounded-lg text-sm font-bold text-brand-contrast bg-brand-500 hover:bg-brand-hover transition-colors"
            >
              <span>Return to Home</span>
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
            {brand.email && (
              <a
                href={`mailto:${brand.email}`}
                className="inline-flex items-center justify-center px-6 py-3 border border-slate-200 text-sm font-semibold rounded-lg text-slate-900 bg-slate-100 hover:bg-slate-100 transition-colors"
              >
                Contact Support
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ThankYouPage;
