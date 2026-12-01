import type { PricePoint } from '@competitor-pulse/contracts';
import { useTranslation } from 'react-i18next';
import { formatDateTime, formatMonthDay } from '../../time';

const WIDTH = 640;
const HEIGHT = 120;
const PADDING = 16;
const AXIS_HEIGHT = 18;

/** The price as a step line from the first point to the last; a point that is not listed leaves a gap. */
export function PriceChart({ points }: { points: PricePoint[] }) {
  const { t } = useTranslation();
  const times = points.map((point) => new Date(point.fetchedAt).getTime());
  const start = Math.min(...times);
  const span = Math.max(...times) - start;
  const amounts = points.flatMap((point) => (point.price?.amount == null ? [] : [point.price.amount]));
  const low = Math.min(...amounts);
  const high = Math.max(...amounts);

  const plotted = points.map((point, index) => ({
    point,
    x: PADDING + (span === 0 ? 0 : (((times[index] ?? start) - start) / span) * (WIDTH - 2 * PADDING)),
    y:
      point.price?.amount == null || high === low
        ? HEIGHT / 2
        : HEIGHT - PADDING - ((point.price.amount - low) / (high - low)) * (HEIGHT - 2 * PADDING),
  }));

  // Each listed point holds its price until the next point; a point after a gap starts a new line.
  const line = plotted
    .map(({ point, x, y }, index) => {
      if (point.price?.amount == null) return '';
      const previous = plotted[index - 1]?.point.price?.amount;
      const nextX = plotted[index + 1]?.x ?? x;
      return `${previous == null ? 'M' : 'L'}${x},${y}H${nextX}`;
    })
    .join('');

  return (
    <svg className="price-chart" viewBox={`0 0 ${WIDTH} ${HEIGHT + AXIS_HEIGHT}`} role="img" aria-label={t('timeline.priceChart')}>
      <path d={line} className="price-line" fill="none" />
      {plotted.map(({ point, x, y }) => {
        if (point.price === null) {
          return (
            <text key={point.fetchedAt} x={x} y={HEIGHT - 4} className="price-gap">
              {t('timeline.chartNotListed')}
            </text>
          );
        }
        if (point.price.amount === null) return null;
        return (
          <circle key={point.fetchedAt} cx={x} cy={y} r={4} className="price-dot">
            <title>{`${point.price.text} · ${formatDateTime(point.fetchedAt)}`}</title>
          </circle>
        );
      })}
      <text x={PADDING} y={HEIGHT + AXIS_HEIGHT - 4} className="price-axis price-axis-start">
        {formatMonthDay(points[0]!.fetchedAt)}
      </text>
      {span > 0 && (
        <text x={WIDTH - PADDING} y={HEIGHT + AXIS_HEIGHT - 4} className="price-axis price-axis-end">
          {formatMonthDay(points.at(-1)!.fetchedAt)}
        </text>
      )}
    </svg>
  );
}
