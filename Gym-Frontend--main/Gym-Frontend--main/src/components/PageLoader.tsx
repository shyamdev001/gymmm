import React from 'react';

interface PageLoaderProps {
  message?: string;
}

/**
 * Route loading: the thin progress bar in the gym's colour along the top, and a calm page-shaped
 * skeleton underneath (title, a line of context, a card). Never a spinner. The message is for
 * screen readers only.
 */
const PageLoader: React.FC<PageLoaderProps> = ({ message = 'Loading...' }) => {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="desk-loader w-full">
      <div className="top-progress" aria-hidden="true" />
      {message && <span className="sr-only">{message}</span>}
      <div aria-hidden="true" className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
        <div className="skeleton h-7 w-56" />
        <div className="skeleton mt-3 h-4 w-80 max-w-full" />
        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          <div className="skeleton h-24" />
          <div className="skeleton h-24" />
          <div className="skeleton h-24" />
        </div>
        <div className="skeleton mt-3 h-56" />
      </div>
    </div>
  );
};

export default PageLoader;
