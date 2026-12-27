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
        fallbackTitle = 'Section encountered an error',
        fallbackSubtitle = 'A problem occurred while rendering this component. You can retry without reloading the whole application.',
        showHomeButton = false,
      } = this.props;

      return (
        <div className="w-full my-4 p-6 sm:p-8 bg-white rounded-2xl border border-rose-200/80 shadow-sm text-center flex flex-col items-center justify-center animate-fadeIn">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 flex items-center justify-center text-rose-600 mb-4 border border-rose-100">
            <AlertTriangle className="w-7 h-7" />
          </div>

          <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight mb-2">
            {fallbackTitle}
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
            {fallbackSubtitle}
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleReset}
              className="btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-xs"
            >
              <RefreshCw className="w-4 h-4" />
              Try Again
            </button>

            {showHomeButton && (
              <button
                type="button"
                onClick={() => (window.location.href = '/')}
                className="btn-outline inline-flex items-center gap-2 px-5 py-2.5 text-xs"
              >
                <Home className="w-4 h-4" />
                Go to Homepage
              </button>
            )}
          </div>

          {process.env.NODE_ENV !== 'production' && this.state.error && (
            <details className="mt-6 text-left w-full max-w-lg bg-slate-50 p-3 rounded-xl border border-slate-200 text-[11px] text-slate-600 font-mono overflow-auto max-h-32">
              <summary className="font-bold cursor-pointer text-slate-700">Debug Info</summary>
              <pre className="mt-2 whitespace-pre-wrap">{this.state.error.stack || this.state.error.message}</pre>
            </details>
          )}
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;