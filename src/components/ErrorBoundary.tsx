import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (import.meta.env.DEV) {
      console.error('Voluma ErrorBoundary caught:', error, info);
    }
  }

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback) {
      return this.props.fallback;
    }

    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 py-16 text-center">
        <p className="text-[11px] font-bold tracking-[0.2em] uppercase text-[#7d562d] dark:text-[#f0bd8b]">
          Archival Recovery
        </p>
        <h1 className="font-editorial mt-2 text-3xl font-semibold text-[#1c1c18] dark:text-[#f4efe6]">
          Something unexpected happened
        </h1>
        <p className="mt-3 max-w-md text-sm text-[#4d4540] dark:text-[#b5aba0]">
          A display module encountered an error. Your saved books and local reading progress remain
          safely intact.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="cursor-pointer rounded-full bg-[#1c1c18] px-5 py-2 text-xs font-semibold text-[#fdf9f3] hover:bg-[#2e2a27] dark:bg-[#f4efe6] dark:text-[#141210]"
          >
            Reload Voluma
          </button>
          <a
            href="/"
            className="rounded-full border border-[#d0c4be] px-5 py-2 text-xs font-semibold text-[#1c1c18] hover:bg-[#f7f3ed] dark:border-[#322d27] dark:text-[#f4efe6] dark:hover:bg-[#221f1b]"
          >
            Return Home
          </a>
        </div>
      </div>
    );
  }
}
