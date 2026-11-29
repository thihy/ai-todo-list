import React from 'react';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('renderer_error', error, info);
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        style={{
          padding: 'var(--space-xl)',
          color: 'var(--accent-danger)',
          background: 'var(--bg-canvas)',
          height: '100vh',
        }}
      >
        <h1 style={{ marginTop: 0 }}>Renderer crashed</h1>
        <pre style={{ whiteSpace: 'pre-wrap' }}>{this.state.error.message}</pre>
        <button
          type="button"
          onClick={() => location.reload()}
          style={{
            marginTop: 'var(--space-md)',
            padding: 'var(--space-sm) var(--space-md)',
            border: '1px solid var(--border-default)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--fg-primary)',
          }}
        >
          Reload
        </button>
      </div>
    );
  }
}
