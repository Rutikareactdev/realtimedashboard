import type { Entry } from "../api";

const ROW_HEIGHT = 56;
const SLOTS = 10;

interface BoardProps {
  entries: Entry[] | null;
  climbed: Set<string>;
  highlight: string | null;
  boardLabel: string;
}

export function Board({ entries, climbed, highlight, boardLabel }: BoardProps) {
  if (entries === null) {
    return <Frame label={boardLabel}><Message>Loading the board…</Message></Frame>;
  }
  if (entries.length === 0) {
    return (
      <Frame label={boardLabel}>
        <Message>
          No scores on this board yet. Press <strong className="text-butter">Simulate players</strong> to start some games.
        </Message>
      </Frame>
    );
  }
  return (
    <Frame label={boardLabel}>
      <ol className="relative" style={{ height: ROW_HEIGHT * SLOTS }}>
        {entries.map((entry) => (
          <Row
            key={entry.userId}
            entry={entry}
            climbed={climbed.has(entry.userId)}
            highlighted={entry.userId === highlight}
          />
        ))}
      </ol>
    </Frame>
  );
}

function Row({ entry, climbed, highlighted }: { entry: Entry; climbed: boolean; highlighted: boolean }) {
  const champion = entry.rank === 1;
  return (
    <li
      className={[
        "board-row absolute inset-x-0 top-0 flex items-center gap-4 px-4 sm:px-6",
        champion ? "bg-butter text-ink" : "",
        highlighted ? "ring-3 ring-inset ring-butter" : "",
      ].join(" ")}
      style={{ height: ROW_HEIGHT, transform: `translateY(${(entry.rank - 1) * ROW_HEIGHT}px)` }}
      data-climbed={climbed && !champion}
    >
      <span className={`digits w-10 text-2xl ${champion ? "" : "text-haze"}`}>{entry.rank}</span>
      <span className="narrow min-w-0 flex-1 truncate text-xl font-semibold">{entry.userId}</span>
      <span className={`digits text-2xl sm:text-3xl ${champion ? "" : "text-butter"}`}>
        {entry.score.toLocaleString()}
      </span>
    </li>
  );
}

function Frame({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section aria-label={`${label} top 10`} className="overflow-hidden rounded-sm border-2 border-ink bg-deep">
      <div className="narrow flex justify-between border-b-2 border-ink bg-ink px-4 py-2 text-sm text-haze sm:px-6">
        <span>Rank and player</span>
        <span>Points</span>
      </div>
      {children}
    </section>
  );
}

function Message({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center justify-center px-6 text-center text-lg text-haze" style={{ height: ROW_HEIGHT * SLOTS }}>
      <span>{children}</span>
    </p>
  );
}
