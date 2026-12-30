import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Replaces the default message; `null` for decorative parts. */
  fallback?: ReactNode;
}

const reloadNotice = (
  <div role="alert" className="mx-auto my-8 max-w-md rounded-2xl border border-slate-800 bg-slate-950/60 p-5 text-center">
    <p className="text-sm font-medium text-slate-300">This part of the page did not load.</p>
    <button
      type="button"
      onClick={() => { window.location.reload(); }}
      className="mt-3 cursor-pointer rounded-xl bg-[#2553E8] px-5 py-2.5 text-xs font-extrabold text-white hover:bg-[#1E45C9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA]"
    >
      Reload
    </button>
  </div>
);

/** Keeps one failed lazy chunk from taking the rest of the page with it. Only a reload retries it. */
export class SectionBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback === undefined ? reloadNotice : this.props.fallback;
  }
}
