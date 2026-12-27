import React from 'react';

interface PageLoaderProps {
  message?: string;
}

const PageLoader: React.FC<PageLoaderProps> = ({ message = 'Loading...' }) => {
  return (
    <div className="flex flex-col items-center justify-center min-h-[40vh] w-full animate-tabFade">
      <div className="w-10 h-10 border-2 border-slate-200 border-t-brand-500 rounded-full animate-spin" />
      {message && (
        <div className="mt-5 font-semibold text-slate-600 text-[13px]">
          {message}
        </div>
      )}
    </div>
  );
};

export default PageLoader;
