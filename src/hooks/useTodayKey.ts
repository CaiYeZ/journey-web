import { useEffect, useState } from 'react';
import { dateKeyNow, millisecondsUntilNextLocalDay } from '../domain/time';

export function useTodayKey(): string {
  const [today, setToday] = useState(() => dateKeyNow());
  useEffect(() => {
    let timer = 0;
    const refresh = () => setToday(dateKeyNow());
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        refresh();
        schedule();
      }, millisecondsUntilNextLocalDay());
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refresh();
        schedule();
      }
    };
    schedule();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return today;
}
