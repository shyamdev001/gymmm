import React from 'react';
import { Link } from 'react-router-dom';
import { useSEO } from '../hooks/useSEO';
import { useBrand } from '../hooks/useBrand';
import { useJoinPath } from '../hooks/useFeatures';

/** Any address the website doesn't have. Not indexed by search engines. */
const NotFound: React.FC = () => {
  const brand = useBrand();
  const joinPath = useJoinPath();
  useSEO({
    canonicalPath: '/404',
    title: `Page not found | ${brand.name}`,
    description: 'This page does not exist.',
    noindex: true,
  });

  return (
    <div className="site-wrap py-14 sm:py-20">
      <section aria-labelledby="not-found-h" className="site-card enter mx-auto max-w-xl p-8 text-center text-slate-900 sm:p-10">
        <p className="chip chip-mute">Error 404</p>
        <h1 id="not-found-h" className="mt-4 text-[30px] font-bold tracking-[-0.02em] sm:text-[36px]">Page not found</h1>
        <p className="mx-auto mt-2 max-w-sm text-[15.5px] leading-relaxed text-slate-600">
          This link doesn’t go anywhere. It may be old or mistyped.
        </p>
        <div className="mt-7 flex flex-col justify-center gap-2.5 sm:flex-row sm:flex-wrap">
          <Link to="/" className="site-btn site-btn-primary">Go to the home page</Link>
          <Link to={joinPath} className="site-btn site-btn-line">{joinPath === '/join' ? 'Join the gym' : 'Contact us'}</Link>
          <Link to="/member" className="site-btn site-btn-line">Member app</Link>
        </div>
      </section>
    </div>
  );
};

export default NotFound;
