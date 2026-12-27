import React from 'react';
import { Link } from 'react-router-dom';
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
        <section aria-labelledby="feature-off-h" className="mx-auto max-w-xl rounded-[2px] border border-slate-200 bg-white p-8 text-center text-slate-900 sm:p-10">
          <h1 id="feature-off-h" className="headline mb-3 text-[34px] font-medium tracking-[-0.03em] sm:text-[40px]">{title}</h1>
          <p className="mb-8 text-[15px] leading-relaxed text-slate-600 sm:text-base">
            {body}
            {phone && <> Or call <a href={`tel:${phone}`} className="font-semibold text-slate-900 underline underline-offset-4">{phone}</a>.</>}
          </p>
          <Link to="/contact" className="btn-primary min-h-11 px-7">
            How to find us
          </Link>
        </section>
      </div>
    </div>
  );
};

export default FeatureGate;
