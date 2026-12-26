import { useDelayHistory } from "../../store/simStore";

const WIDTH = 300;
const HEIGHT = 90;

/** Average delay of both controllers over time, on one shared scale. */
export default function DelayChart() {
  const history = useDelayHistory();
  if (history.length < 2) return <p className="verdict">The delay chart appears after a few seconds.</p>;

  const first = history[0].tick;
  const span = history.at(-1)!.tick - first;
  const top = Math.ceil(Math.max(...history.map((p) => Math.max(p.adaptive, p.fixed)), 1) / 10) * 10;
  const line = (key: "adaptive" | "fixed") =>
    history
      .map((p) => `${((p.tick - first) / span) * WIDTH},${HEIGHT - (p[key] / top) * HEIGHT}`)
      .join(" ");

  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label="Average delay over time">
        <line x1="0" x2={WIDTH} y1={HEIGHT / 2} y2={HEIGHT / 2} />
        <polyline className="fixed" points={line("fixed")} />
        <polyline className="adaptive" points={line("adaptive")} />
      </svg>
      <figcaption>
        <span>tick {first}</span>
        <span>top of chart {top} s</span>
        <span>tick {history.at(-1)!.tick}</span>
      </figcaption>
    </figure>
  );
}
