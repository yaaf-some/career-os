import { ScreenHead } from './Shell';

/** Placeholders until the briefing and the board are built on the real API. */
export function TodayPage() {
  return (
    <main className="screen">
      <ScreenHead>
        Since <em>yesterday.</em>
      </ScreenHead>
      <p className="sub">The briefing is not built yet.</p>
    </main>
  );
}

export function SearchPage() {
  return (
    <main className="screen">
      <ScreenHead>
        Your <em>search.</em>
      </ScreenHead>
      <p className="sub">The board is not built yet.</p>
    </main>
  );
}
