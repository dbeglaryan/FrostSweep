import { Component, type ReactNode, type ErrorInfo } from 'react';
import { Copy, OctagonAlert, RefreshCw } from 'lucide-react';
import { WINDOW_PROBLEM } from '../lib/errors';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  stack: string;   // where in the page it failed, for Copy details
  copied: string;  // what the status line says after Copy details
}

/**
 * Replaces the page when it fails (section 5.17 of the design). The technical text is never shown:
 * it goes to the console, and Copy details puts it on the clipboard for a problem report.
 */
export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { error: null, stack: '', copied: '' };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('FrostSweep window error:', error, info.componentStack);
    this.setState({ stack: info.componentStack ?? '' });
  }

  copyDetails = async () => {
    const { error, stack } = this.state;
    const details = [
      'FrostSweep window error', `${error?.name}: ${error?.message}`, error?.stack ?? '', stack, navigator.userAgent,
    ].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(details);
      this.setState({ copied: 'The details are copied.' });
    } catch {
      this.setState({ copied: 'The details could not be copied. They are in the developer console.' });
    }
  };

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen p-6 bg-bg text-text">
          <div role="alert" className="card mx-auto max-w-[48rem] p-6 space-y-3">
            <OctagonAlert size={16} className="text-danger" aria-hidden="true" />
            <h1 className="text-xl font-semibold">{WINDOW_PROBLEM.title}</h1>
            <p className="text-text-2">{WINDOW_PROBLEM.text}</p>
            <div className="flex flex-wrap gap-2">
              {/* The whole page loads again, so nothing of the broken one is kept. */}
              <button onClick={() => window.location.reload()} className="btn btn-main">
                <RefreshCw size={16} /> {WINDOW_PROBLEM.action}
              </button>
              <button onClick={this.copyDetails} className="btn">
                <Copy size={16} /> Copy details
              </button>
            </div>
            <p role="status" className="text-xs text-text-2">{this.state.copied}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
