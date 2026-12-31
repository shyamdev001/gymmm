import React from 'react';
import { Link } from 'react-router-dom';
import { Phone } from 'lucide-react';
import { useFeatures } from '../hooks/useFeatures';
import { useBrand } from '../hooks/useBrand';
import type { FeatureKey } from '../config/features';

type PublicFeature = Extract<FeatureKey, 'store' | 'onlineJoin' | 'memberRenewal'>;

const COPY: Record<PublicFeature, { title: string; body: string }> = {
  store: { title: 'The shop is closed', body: 'Ask at the front desk for anything you need.' },
  onlineJoin: { title: 'Join at the gym', body: 'Joining online isn’t available. Come in and the front desk will set you up.' },
  memberRenewal: { title: 'Renew at the front desk', body: 'Renewing online isn’t available. The front desk can renew you in a minute.' },
};

/** Public website pages for features a gym can switch off: the page when on, a plain note when off */
const FeatureGate: React.FC<{ feature: PublicFeature; children: React.ReactNode }> = ({ feature, children }) => {
  const features = useFeatures();
  const brand = useBrand();
  if (features[feature]) return <>{children}</>;
  const { title, body } = COPY[feature];
  const phone = (brand.phone || '').trim();
  return (
    <div className="pt-20">
      <div className="container mx-auto flex-grow px-4 py-16">
        <section aria-labelledby="feature-off-h" className="enter mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-900 shadow-sm sm:p-10">
          <h1 id="feature-off-h" className="mb-3 text-[28px] font-bold leading-tight tracking-[-0.02em] sm:text-[32px]">{title}</h1>
          <p className="mb-7 text-[15px] leading-relaxed text-slate-600 sm:text-base">
            {body}
            {phone && <> Or call <a href={`tel:${phone}`} className="font-semibold text-brand-700 underline underline-offset-4">{phone}</a>.</>}
          </p>
          <div className="flex flex-col justify-center gap-2 sm:flex-row">
            <Link to="/contact" className="btn-primary inline-flex min-h-11 items-center justify-center px-6">
              How to find us
            </Link>
            {phone && (
              <a href={`tel:${phone}`} className="btn-outline inline-flex min-h-11 items-center justify-center gap-2 px-5">
                <Phone size={16} aria-hidden="true" /> Call the gym
              </a>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

export default FeatureGate;
