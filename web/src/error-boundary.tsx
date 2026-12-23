import { Component, useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'

interface State {
  hasError: boolean
  errorRef: string
}

function ErrorTestProbe() {
  const [shouldThrow, setShouldThrow] = useState(false)
  useEffect(() => {
    const handler = () => setShouldThrow(true)
    window.addEventListener('corefit:test-error-boundary', handler)
    return () => window.removeEventListener('corefit:test-error-boundary', handler)
  }, [])
  if (shouldThrow) {
    throw new Error('Synthetic UI error probe')
  }
  return null
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, errorRef: 'ERR-UI-500' }

  static getDerivedStateFromError(): State {
    return { hasError: true, errorRef: 'ERR-UI-500' }
  }

  componentDidCatch() {
    // Intentionally suppress raw stack traces from end-user UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="access" role="alert">
          <div className="access-bar">
            <div className="brand">
              <img src="/corefit-192.png" alt="" width="36" />
              Core Fit AMS
            </div>
          </div>
          <section className="panel" style={{ maxWidth: 460, margin: '1rem auto' }}>
            <div className="row-card-head">
              <h1 style={{ margin: 0, fontSize: '1.35rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <AlertTriangle aria-hidden="true" /> Something went wrong
              </h1>
              <span className="pill">{this.state.errorRef}</span>
            </div>
            <p>
              An unexpected display issue occurred. Your saved records remain intact. Reload the workspace to continue.
            </p>
            <div className="actions" style={{ marginTop: '1rem' }}>
              <button
                type="button"
                className="primary"
                style={{ minHeight: 44 }}
                onClick={() => window.location.reload()}
              >
                <RotateCcw aria-hidden="true" /> Reload workspace
              </button>
            </div>
          </section>
        </main>
      )
    }

    return (
      <>
        <ErrorTestProbe />
        {this.props.children}
      </>
    )
  }
}
