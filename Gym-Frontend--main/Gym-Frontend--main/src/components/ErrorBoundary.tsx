import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackSubtitle?: string;
  onReset?: () => void;
  showHomeButton?: boolean;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary caught error]:', error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
    if (this.props.onReset) {
      this.props.onReset();
    }
  };

  public render() {
    if (this.state.hasError) {
      const {
        fallbackTitle = 'This part of the page didn’t load',
        fallbackSubtitle = 'Nothing you saved is lost. Try again, and if it keeps happening, reload the page.',
        showHomeButton = false,
      } = this.props;

      return (
        <div role="alert" className="enter mx-auto my-4 w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto mb-4 grid h-11 w-11 place-items-center rounded-xl bg-rose-50 text-rose-600">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <h3 className="mb-1.5 text-[17px] font-semibold text-slate-900">{fallbackTitle}</h3>
          <p className="mx-auto mb-6 max-w-md text-[14px] leading-relaxed text-slate-500">{fallbackSubtitle}</p>
          <div className="flex flex-col-reverse justify-center gap-2 sm:flex-row">
            {showHomeButton && (
              <button
                type="button"
                onClick={() => (window.location.href = '/')}
                className="btn-outline inline-flex min-h-11 items-center justify-center gap-2 px-5 text-[14px]"
              >
                <Home className="h-4 w-4" aria-hidden="true" />
                Go to Homepage
              </button>
            )}
            <button
              type="button"
              onClick={this.handleReset}
              className="btn-primary inline-flex min-h-11 items-center justify-center gap-2 px-5 text-[14px]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
          </div>

          {process.env.NODE_ENV !== 'production' && this.state.error && (
            <details className="mx-auto mt-6 max-h-40 w-full max-w-lg overflow-auto rounded-[10px] border border-slate-200 bg-slate-50 p-3 text-left text-[12px] text-slate-600">
              <summary className="cursor-pointer font-semibold text-slate-700">Technical details</summary>
              <pre className="mt-2 whitespace-pre-wrap font-mono">{this.state.error.stack || this.state.error.message}</pre>
            </details>
          )}
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;