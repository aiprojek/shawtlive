import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface PanelErrorBoundaryProps {
  children: ReactNode;
}

interface PanelErrorBoundaryState {
  hasError: boolean;
}

export class PanelErrorBoundary extends Component<PanelErrorBoundaryProps, PanelErrorBoundaryState> {
  state: PanelErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): PanelErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error is intentionally contained within this panel so broadcast/recording keeps running.
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#E5483F]/30 bg-[#1B1314] px-5 py-10 text-center"
        >
          <AlertTriangle className="h-6 w-6 text-[#FCA5A5]" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#F9FAFB]">Panel mengalami gangguan</p>
            <p className="text-xs text-[#A1A7B3] max-w-sm leading-relaxed">
              Tampilan panel ini gagal dimuat. Coba muat ulang panel atau segarkan halaman.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false })}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#E5483F] px-4 text-xs font-semibold text-white hover:bg-[#d13b33] transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Muat Ulang Panel</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-[40px] items-center rounded-xl border border-white/[0.12] bg-[#1A1D22] px-4 text-xs font-medium text-[#E5E7EB] hover:bg-[#23272F] transition-colors"
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
