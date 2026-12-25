import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  label?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary:${this.props.label ?? 'app'}]`, error, info);
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center h-full w-full gap-3 p-6 bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 font-mono">
          <div className="text-xs uppercase tracking-[0.2em] text-red-500">
            {this.props.label ? `${this.props.label} crashed` : 'Something went wrong'}
          </div>
          <p className="text-xs text-zinc-500 max-w-md text-center break-words">
            {this.state.message}
          </p>
          <div className="flex items-center gap-2 mt-1">
            <button
              onClick={this.handleReset}
              className="px-3 py-1 text-xs uppercase tracking-widest border border-zinc-400 dark:border-zinc-600 rounded-sm hover:border-sky-500 hover:text-sky-500 transition-colors cursor-pointer"
            >
              Try again
            </button>
            <button
              onClick={() => window.location.reload()}
              className="px-3 py-1 text-xs uppercase tracking-widest border border-zinc-400 dark:border-zinc-600 rounded-sm hover:border-zinc-300 transition-colors cursor-pointer"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
