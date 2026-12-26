import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { DateFilter } from '../domain/types';
import {
  addMonths,
  monthGrid,
  presetRange,
  type DatePreset,
  yearMonthLabel
} from '../domain/time';
import { Dialog } from './Dialog';

interface DateFilterDialogProps {
  open: boolean;
  initial: DateFilter | null;
  todayKey: string;
  onApply: (filter: DateFilter) => void;
  onClear: () => void;
  onClose: () => void;
}

type Mode = 'single' | 'range';

const SHORTCUTS: { id: DatePreset; label: string }[] = [
  { id: 'today', label: '今天' },
  { id: 'yesterday', label: '昨天' },
  { id: 'last7', label: '近 7 天' },
  { id: 'week', label: '本周' },
  { id: 'month', label: '本月' },
  { id: 'year', label: '今年' }
];

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

function monthOf(dateKey: string): { year: number; month: number } {
  return { year: Number(dateKey.slice(0, 4)), month: Number(dateKey.slice(5, 7)) };
}

export function DateFilterDialog({
  open,
  initial,
  todayKey,
  onApply,
  onClear,
  onClose
}: DateFilterDialogProps) {
  const [mode, setMode] = useState<Mode>('single');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [preset, setPreset] = useState<DatePreset>('custom');
  const [view, setView] = useState(() => monthOf(todayKey));
  const anchor = useRef<string | null>(null);
  const dragging = useRef(false);
  const moved = useRef(false);

  useEffect(() => {
    if (!open) return;
    setFrom(initial?.from ?? null);
    setTo(initial?.to ?? null);
    setMode(initial && initial.from !== initial.to ? 'range' : 'single');
    setPreset('custom');
    setView(monthOf(initial?.from ?? todayKey));
  }, [open, initial, todayKey]);

  const choose = (date: string) => {
    setPreset('custom');
    if (mode === 'single') {
      const next = from === date ? null : date;
      setFrom(next);
      setTo(next);
      return;
    }
    if (!from || (from && to)) {
      setFrom(date);
      setTo(null);
    } else if (date === from) {
      setFrom(null);
      setTo(null);
    } else {
      setFrom(from < date ? from : date);
      setTo(from < date ? date : from);
    }
  };

  const choosePreset = (id: DatePreset) => {
    const range = presetRange(id, todayKey);
    if (!range) return;
    setPreset(id);
    setFrom(range.from);
    setTo(range.to);
    setMode(range.from === range.to ? 'single' : 'range');
    setView(monthOf(range.from));
  };

  const canApply = Boolean(from && (mode === 'single' || to));
  const currentMonth = `${view.year}-${String(view.month).padStart(2, '0')}`;
  const cells = monthGrid(view.year, view.month);

  return (
    <Dialog open={open} onClose={onClose} title="按创建日期筛选" className="date-dialog">
      <div className="date-panel">
        <div className="segmented" role="group" aria-label="日期选择方式">
          <button
            type="button"
            className={mode === 'single' ? 'is-active' : ''}
            aria-pressed={mode === 'single'}
            onClick={() => { setMode('single'); if (from && !to) setTo(from); }}
          >
            单日
          </button>
          <button
            type="button"
            className={mode === 'range' ? 'is-active' : ''}
            aria-pressed={mode === 'range'}
            onClick={() => { setMode('range'); setTo(null); }}
          >
            范围
          </button>
        </div>

        <div className="preset-grid">
          {SHORTCUTS.map((item) => (
            <button
              type="button"
              key={item.id}
              className={preset === item.id ? 'is-active' : ''}
              onClick={() => choosePreset(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="calendar-head">
          <button
            type="button"
            className="icon-button"
            aria-label="上个月"
            onClick={() => setView((value) => addMonths(value.year, value.month, -1))}
          >
            <ChevronLeft size={20} />
          </button>
          <strong>{yearMonthLabel(view.year, view.month)}</strong>
          <button
            type="button"
            className="icon-button"
            aria-label="下个月"
            onClick={() => setView((value) => addMonths(value.year, value.month, 1))}
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="calendar-grid" role="grid" aria-label="日期">
          {WEEKDAYS.map((label) => (
            <span className="calendar-weekday" key={label} role="columnheader">{label}</span>
          ))}
          {cells.map((date) => {
            const isOutside = !date.startsWith(currentMonth);
            const isEndpoint = date === from || date === to;
            const inRange = Boolean(from && to && date > from && date < to);
            return (
              <button
                type="button"
                role="gridcell"
                key={date}
                className={[
                  'calendar-day',
                  isOutside ? 'is-outside' : '',
                  date === todayKey ? 'is-today' : '',
                  isEndpoint ? 'is-endpoint' : '',
                  inRange ? 'is-in-range' : ''
                ].filter(Boolean).join(' ')}
                aria-label={date}
                aria-selected={Boolean(isEndpoint || inRange)}
                onPointerDown={(event) => {
                  if (mode !== 'range' || event.button !== 0) return;
                  anchor.current = date;
                  dragging.current = true;
                  moved.current = false;
                  window.addEventListener('pointerup', () => {
                    dragging.current = false;
                    window.setTimeout(() => { moved.current = false; }, 0);
                  }, { once: true });
                }}
                onPointerEnter={() => {
                  if (!dragging.current || !anchor.current) return;
                  moved.current = true;
                  setPreset('custom');
                  setFrom(anchor.current < date ? anchor.current : date);
                  setTo(anchor.current < date ? date : anchor.current);
                }}
                onClick={() => {
                  if (moved.current) return;
                  choose(date);
                }}
              >
                {Number(date.slice(8, 10))}
              </button>
            );
          })}
        </div>

        <div className="date-custom">
          <label>
            <span>起始日</span>
            <input
              type="date"
              value={from ?? ''}
              onChange={(event) => {
                const value = event.target.value || null;
                setFrom(value);
                setPreset('custom');
                if (mode === 'single') setTo(value);
                else if (to && value && value > to) setTo(value);
              }}
            />
          </label>
          <span aria-hidden="true">至</span>
          <label>
            <span>结束日</span>
            <input
              type="date"
              value={to ?? ''}
              disabled={mode === 'single'}
              onChange={(event) => {
                const value = event.target.value || null;
                setPreset('custom');
                if (value && from && value < from) {
                  setFrom(value);
                  setTo(from);
                } else {
                  setTo(value);
                }
              }}
            />
          </label>
        </div>

        <div className="date-explainer">
          {!from
            ? '选择一个日期，或拖动选择一段日期。'
            : mode === 'single'
              ? `已选择 ${from}`
              : to
                ? `${from} 至 ${to}`
                : `从 ${from} 开始，再选结束日；也可以直接拖动。`}
        </div>
        <footer className="dialog-actions">
          <button type="button" className="button quiet" onClick={() => { onClear(); onClose(); }}>
            清除日期
          </button>
          <span className="action-spacer" />
          <button type="button" className="button quiet" onClick={onClose}>取消</button>
          <button
            type="button"
            className="button primary"
            disabled={!canApply}
            onClick={() => {
              if (!from) return;
              onApply({ from, to: mode === 'single' ? from : (to ?? from) });
              onClose();
            }}
          >
            应用
          </button>
        </footer>
      </div>
    </Dialog>
  );
}
