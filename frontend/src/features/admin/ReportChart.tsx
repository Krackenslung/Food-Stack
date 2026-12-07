import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Report } from '../../lib/api/types'
import { useCurrency, useMoney } from '../shared/queries'
import { niceMax } from './RevenueChart'
import './ReportChart.css'

type Props = {
  series: Report['series']
  /** The highest day is drawn in the strong brand colour. */
  peakDate: string
  locale: string
}

/** Daily revenue bars: a plain flex chart (no chart library), three y-axis ticks. */
export function ReportChart({ series, peakDate, locale }: Props) {
  const { t } = useTranslation()
  const money = useMoney()
  const currency = useCurrency()
  const [active, setActive] = useState<number | null>(null)

  const top = niceMax(Math.max(...series.map((point) => Number(point.revenue))))
  const ticks = [top, top / 2, 0]
  const compact = new Intl.NumberFormat(locale, {
    notation: 'compact',
    maximumFractionDigits: 1,
    style: 'currency',
    currency,
  })
  // Thin the x labels so they never touch: about 14 labels at most.
  const every = Math.max(1, Math.ceil(series.length / 14))
  const label = (date: string, long = false) =>
    new Date(`${date}T12:00:00`).toLocaleDateString(
      locale,
      long
        ? { month: 'short', day: 'numeric' }
        : series.length > 14
          ? { day: 'numeric' }
          : { weekday: 'short' },
    )

  return (
    <div className="fs-reportchart">
      <ol className="fs-reportchart__ticks" aria-hidden="true">
        {ticks.map((tick) => (
          <li key={tick}>{compact.format(tick)}</li>
        ))}
      </ol>
      <ul className="fs-reportchart__bars" onMouseLeave={() => setActive(null)}>
        {series.map((point, index) => (
          <li key={point.date}>
            <button
              type="button"
              className="fs-reportchart__bar"
              data-peak={point.date === peakDate}
              style={{ height: `${(Number(point.revenue) / top) * 100}%` }}
              title={`${label(point.date, true)} · ${money(point.revenue)}`}
              aria-label={t('reports.barLabel', {
                date: label(point.date, true),
                revenue: money(point.revenue),
                count: point.orders,
              })}
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
              data-active={active === index}
            />
            <span aria-hidden="true">
              {(series.length - 1 - index) % every === 0 ? label(point.date) : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
