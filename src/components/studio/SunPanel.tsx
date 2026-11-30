import { AnimatePresence, motion } from 'motion/react';
import { Pause, Play, Sunrise, Sunset } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { sunTimes } from '../../../shared/sun';
import { MONTHS_SHORT } from '../../lib/format';
import { useStudio } from '../../store/studio';
import { Segmented } from '../ui/primitives';
import { sunDateUTC, sunVector, utcOffsetHours } from '../viewport/SunRig';

const KEY_DATES: { label: string; md: string }[] = [
  { label: 'Mar 21', md: '03-21' },
  { label: 'Jun 21', md: '06-21' },
  { label: 'Sep 23', md: '09-23' },
  { label: 'Dec 21', md: '12-21' },
];

export function SunPanel() {
  const viewMode = useStudio((s) => s.viewMode);
  const frame = useStudio((s) => s.frame);
  const month = useStudio((s) => s.month);
  const set = useStudio((s) => s.set);
  return (
    <AnimatePresence>
      {viewMode === 'sun' && frame && <SunControls key="sun" lon={frame.lon0} lat={frame.lat0} />}
      {viewMode === '3d' && (
        <motion.div
          key="season"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.18 }}
          className="glass absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-[14px] px-3 py-2 shadow-[var(--shadow-float)] ring-1 ring-line max-md:bottom-[72px]"
        >
          <span className="text-[11px] font-semibold tracking-[0.04em] text-ink-3 uppercase">Season</span>
          <div className="flex gap-0.5">
            {MONTHS_SHORT.map((m, i) => (
              <button
                key={m}
                onClick={() => set('month', i + 1)}
                className={`h-7 w-8 rounded-[7px] text-[11.5px] font-medium transition-colors max-sm:w-6 max-sm:text-[10px] ${month === i + 1 ? 'bg-accent text-white' : 'text-ink-2 hover:bg-black/[0.05]'}`}
              >
                {m.slice(0, 3)}
              </button>
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function SunControls({ lon, lat }: { lon: number; lat: number }) {
  const sunDate = useStudio((s) => s.sunDate);
  const minutes = useStudio((s) => s.sunMinutes);
  const set = useStudio((s) => s.set);
  const [playing, setPlaying] = useState(false);
  const year = Number(sunDate.slice(0, 4));

  const times = useMemo(() => {
    const [y, m, d] = sunDate.split('-').map(Number);
    const t = sunTimes(new Date(Date.UTC(y, m - 1, d, 6)), lat, lon);
    const toLocal = (dt: Date | null, fallback = 360) => !dt || Number.isNaN(dt.getTime()) ? fallback : (dt.getUTCHours() * 60 + dt.getUTCMinutes() + utcOffsetHours(lon, lat) * 60 + 1440) % 1440;
    return { rise: toLocal(t.sunrise, 360), set: toLocal(t.sunset, 1080), noon: toLocal(t.solarNoon, 720) };
  }, [sunDate, lat, lon]);

  const sun = useMemo(() => sunVector(sunDateUTC(sunDate, minutes, lon, lat), lat, lon), [sunDate, minutes, lon, lat]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      const st = useStudio.getState();
      let next = st.sunMinutes + dt * 0.09;
      if (next > times.set + 20) next = times.rise - 20;
      st.set('sunMinutes', next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, times]);

  const dayOfYear = Math.round((Date.UTC(year, Number(sunDate.slice(5, 7)) - 1, Number(sunDate.slice(8, 10))) - Date.UTC(year, 0, 1)) / 86400000);
  const fmt = (m: number) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(Math.floor(((m % 60) + 60) % 60)).padStart(2, '0')}`;
  const tz = utcOffsetHours(lon, lat);
  const keyValue = KEY_DATES.find((k) => sunDate.endsWith(k.md))?.md ?? '';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.18 }}
      className="glass absolute bottom-3 left-1/2 z-20 w-[min(620px,calc(100%-24px))] -translate-x-1/2 rounded-[16px] px-4 py-3 shadow-[var(--shadow-float)] ring-1 ring-line max-md:bottom-[72px]"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            aria-label={playing ? 'Pause' : 'Play day'}
            onClick={() => setPlaying((p) => !p)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-white hover:bg-accent-strong"
          >
            {playing ? <Pause size={14} /> : <Play size={14} className="ml-0.5" />}
          </button>
          <div>
            <div className="text-[15px] font-semibold tabular">
              {fmt(minutes)} <span className="text-[11px] font-normal text-ink-3">UTC{tz >= 0 ? '+' : ''}{tz === 5.5 ? '5:30' : tz}</span>
            </div>
            <div className="text-[11px] text-ink-3 tabular">
              {sun.altitude > 0 ? `Sun ${((sun.altitude * 180) / Math.PI).toFixed(0)}° high · bearing ${sun.azimuthDeg.toFixed(0)}°` : 'Sun below horizon'}
            </div>
          </div>
        </div>
        <Segmented size="sm" value={keyValue} onChange={(md) => set('sunDate', `${year}-${md}`)} options={KEY_DATES.map((k) => ({ value: k.md, label: k.label, title: k.md === '06-21' ? 'Summer solstice' : k.md === '12-21' ? 'Winter solstice' : 'Equinox' }))} />
      </div>
      <div className="flex items-center gap-2">
        <Sunrise size={13} className="shrink-0 text-ink-3" />
        <span className="w-9 text-[10.5px] text-ink-3 tabular">{fmt(times.rise)}</span>
        <input
          type="range"
          aria-label="Time of day"
          className="range flex-1"
          min={Math.floor(times.rise - 30)}
          max={Math.ceil(times.set + 30)}
          step={5}
          value={minutes}
          style={{ ['--fill' as string]: `${((minutes - (times.rise - 30)) / (times.set - times.rise + 60)) * 100}%` }}
          onChange={(e) => (setPlaying(false), set('sunMinutes', Number(e.target.value)))}
        />
        <span className="w-9 text-right text-[10.5px] text-ink-3 tabular">{fmt(times.set)}</span>
        <Sunset size={13} className="shrink-0 text-ink-3" />
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className="w-[62px] text-[11px] text-ink-3">Date</span>
        <input
          type="range"
          aria-label="Day of year"
          className="range flex-1"
          min={0}
          max={364}
          value={dayOfYear}
          style={{ ['--fill' as string]: `${(dayOfYear / 364) * 100}%` }}
          onChange={(e) => {
            const d = new Date(Date.UTC(year, 0, 1) + Number(e.target.value) * 86400000);
            set('sunDate', d.toISOString().slice(0, 10));
          }}
        />
        <span className="w-12 text-right text-[11.5px] font-medium tabular">
          {MONTHS_SHORT[Number(sunDate.slice(5, 7)) - 1]} {Number(sunDate.slice(8, 10))}
        </span>
      </div>
    </motion.div>
  );
}
