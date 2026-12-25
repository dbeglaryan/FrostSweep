import { Component, type ReactNode, type ErrorInfo } from 'react';
import { Copy, OctagonAlert, RefreshCw } from 'lucide-react';
import { WINDOW_PROBLEM, windowErrorDetails } from '../lib/errors';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  stack: string;   // where in the page it failed, for Copy details
  copied: string;  // what the status line says after Copy details
}

/**
 * Replaces the whole page when any part of it fails, so the window is never empty. The technical text is never shown:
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
    try {
      await navigator.clipboard.writeText(windowErrorDetails(error, stack, navigator.userAgent));
      this.setState({ copied: 'The details are copied.' });
    } catch {
      this.setState({ copied: 'The details could not be copied. Try again.' });
    }
  };

  render() {
    if (this.state.error) {
      return (
        <div className="fr-page fr-report">
          <div role="alert" className="fr-panel fr-panel-main">
            <div className="outcome">
              <OctagonAlert className="fr-icon fr-danger" aria-hidden="true" />
              <div className="fr-grow">
                <h1 className="max-w-fit">{WINDOW_PROBLEM.title}</h1>
                <p className="fr-quiet fr-prose mt-2">{WINDOW_PROBLEM.text}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {/* The whole page loads again, so nothing of the broken one is kept. */}
              <button onClick={() => window.location.reload()} className="fr-button fr-button-main">
                <RefreshCw className="fr-icon fr-icon-small" aria-hidden="true" /> {WINDOW_PROBLEM.action}
              </button>
              <button onClick={this.copyDetails} className="fr-button">
                <Copy className="fr-icon fr-icon-small" aria-hidden="true" /> Copy details
              </button>
            </div>
            <p role="status" className="fr-small fr-quiet">{this.state.copied}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
