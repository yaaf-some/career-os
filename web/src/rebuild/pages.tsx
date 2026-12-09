import { ScreenHead } from './Shell';

export { TodayPage } from './Today';

/** A placeholder until the board is built on the real API. */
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
