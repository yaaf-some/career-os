/** Presentation only; Stage owns the current renderer attempt and readiness. */
export type WorldLoadingPhase =
  'preparing' | 'loading' | 'rigging' | 'frame' | 'reconnecting' | 'failed' | 'ready' | 'fallback';
const messages: Record<Exclude<WorldLoadingPhase, 'fallback'>, string> = {
  preparing: 'Preparing the cove…',
  loading: 'Loading the cove…',
  rigging: 'Rigging the boat…',
  frame: 'Waiting for the first frame…',
  reconnecting: 'Returning to the cove…',
  ready: 'The cove is ready.',
  failed: 'The cove could not load.',
};
export function WorldLoading({
  phase,
  onFallback,
  onRetry,
  onMenu,
}: {
  phase: Exclude<WorldLoadingPhase, 'fallback'>;
  onFallback?: () => void;
  onRetry?: () => void;
  onMenu?: () => void;
}) {
  return (
    <section
      className="waterline-entry"
      data-state={phase}
      aria-hidden={phase === 'ready' || undefined}
      inert={phase === 'ready'}
      aria-label="Waterline loading"
    >
      <h1 className="waterline-entry-title">Waterline</h1>
      {onMenu && (
        <button className="waterline-entry-menu" type="button" aria-haspopup="dialog" onClick={onMenu}>
          Menu
        </button>
      )}
      <div className="waterline-entry-footer">
        <EntryWinch />
        <p className="waterline-entry-status" role="status">
          {messages[phase]}
        </p>
        <div className="waterline-entry-actions">
          {onRetry && (
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          )}
          {onFallback && (
            <button type="button" className="waterline-entry-alternate" onClick={onFallback}>
              Continue without 3D
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

/** A genuine failure restores the accessible nonspatial controls immediately. */
export function WorldLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="waterline-load-error" role="status">
      <span>3D cove unavailable.</span>
      <button type="button" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

/** Brass drum keeps winding; the line itself retracts only on actual boot milestones. */
function EntryWinch() {
  return (
    <svg className="waterline-entry-winch" viewBox="0 0 120 96" aria-hidden="true" focusable="false">
      <ellipse
        className="waterline-entry-water"
        cx="61"
        cy="83"
        rx="33"
        ry="5"
        fill="#779ea5"
        fillOpacity=".23"
      />
      <path d="M20 42H91L88 48H23Z" fill="#6b4829" stroke="#c28b4a" strokeWidth="1.5" />
      <path d="M25 39V20Q25 14 31 14H81Q87 14 87 20V39" fill="#17343a" stroke="#ba8750" strokeWidth="3" />
      <path d="M31 17H77V37H31Z" fill="#a78252" stroke="#422d20" strokeWidth="1.5" />
      <path
        d="M34 17V37M39 17V37M44 17V37M49 17V37M54 17V37M59 17V37M64 17V37M69 17V37M74 17V37"
        stroke="#5a4029"
        strokeWidth="1"
      />
      <g className="waterline-entry-drum">
        <circle cx="80" cy="27" r="12" fill="#987044" stroke="#e4b979" strokeWidth="2.5" />
        <path
          d="M80 19V35M72 27H88M74.4 21.4L85.6 32.6M74.4 32.6L85.6 21.4"
          stroke="#483429"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="80" cy="27" r="3" fill="#f1c987" stroke="#5b3d28" strokeWidth="1" />
      </g>
      <path d="M33 17V38" stroke="#f1c987" strokeWidth="2" strokeLinecap="round" />
      <circle cx="27" cy="44" r="1.5" fill="#e4bd81" />
      <circle cx="84" cy="44" r="1.5" fill="#e4bd81" />
      <path
        className="waterline-entry-line"
        d="M56 34V78"
        stroke="#f1d7a6"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <g className="waterline-entry-hook">
        <circle cx="56" cy="78" r="2" fill="#e4b979" />
        <path
          d="M56 80V85Q56 91 62 88L64 85"
          fill="none"
          stroke="#d5b575"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </g>
      <circle className="waterline-entry-lantern" cx="97" cy="40" r="3.5" fill="#ffd58a" />
    </svg>
  );
}
