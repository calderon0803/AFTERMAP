/**
 * The game calendar: days since taking office, and the date they make.
 *
 * Time runs in game days at TIME.DAYS_PER_SECOND times the chosen speed, and
 * stops while paused. Dates are computed in UTC so no time zone or daylight
 * saving change can shift a day.
 */

import { TIME } from '../config/game.config.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const START = Date.parse(`${TIME.START_DATE}T00:00:00Z`);

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** What happened while the clock advanced: the simulation settles accounts on these. */
export type CalendarTick = { days: number; newMonth: boolean; newYear: boolean };

export const createCalendar = (initialDays = 0) => {
  let days = Math.max(0, initialDays);
  let speedIndex = 0;
  let paused = false;

  const dateOf = (elapsed: number): Date => new Date(START + Math.floor(elapsed) * DAY_MS);

  return {
    /**
     * Runs the clock for a slice of real time.
     * @param seconds real seconds
     */
    advance: (seconds: number): CalendarTick => {
      if (paused) return { days: 0, newMonth: false, newYear: false };
      const before = dateOf(days);
      const wholeBefore = Math.floor(days);
      days += seconds * TIME.DAYS_PER_SECOND * TIME.SPEEDS[speedIndex];
      const after = dateOf(days);
      return {
        days: Math.floor(days) - wholeBefore,
        newMonth: after.getUTCMonth() !== before.getUTCMonth() || after.getUTCFullYear() !== before.getUTCFullYear(),
        newYear: after.getUTCFullYear() !== before.getUTCFullYear(),
      };
    },

    /** Days since taking office, with the fraction of the current one. */
    days: (): number => days,
    date: (): Date => dateOf(days),
    /** "12 jun 2027" */
    shortDate: (): string => shortDateOf(days),
    /** "junio de 2027" */
    monthName: (): string => {
      const date = dateOf(days);
      return `${MONTH_NAMES[date.getUTCMonth()]} de ${date.getUTCFullYear()}`;
    },

    speedIndex: (): number => speedIndex,
    /** @param index into TIME.SPEEDS; also resumes the clock */
    setSpeed: (index: number): void => {
      speedIndex = Math.max(0, Math.min(TIME.SPEEDS.length - 1, Math.round(index)));
      paused = false;
    },
    isPaused: (): boolean => paused,
    setPaused: (value: boolean): void => {
      paused = value;
    },
  };
};

export type Calendar = ReturnType<typeof createCalendar>;

/** "12 jun 2027", for any number of days since taking office. */
export const shortDateOf = (days: number): string => {
  const date = new Date(START + Math.floor(Math.max(0, days)) * DAY_MS);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
};
