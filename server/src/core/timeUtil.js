'use strict';
// JST の時刻の扱い（実装仕様書 3.2）。Mac のタイムゾーン設定に頼らない。
const JST = 9 * 3600 * 1000;
const pad = (n) => String(n).padStart(2, '0');
const toJ = (d) => new Date(new Date(d).getTime() + JST);

function iso(d) {
  const j = toJ(d);
  return `${j.getUTCFullYear()}-${pad(j.getUTCMonth() + 1)}-${pad(j.getUTCDate())}` +
    `T${pad(j.getUTCHours())}:${pad(j.getUTCMinutes())}:${pad(j.getUTCSeconds())}+09:00`;
}
function dateStr(d) { return iso(d).slice(0, 10); }
function hhmm(d) { return iso(d).slice(11, 16); }
function minutesOf(s) { const [h, m] = s.split(':').map(Number); return h * 60 + m; }
function minutesOfDay(d) { const j = toJ(d); return j.getUTCHours() * 60 + j.getUTCMinutes(); }
function weekdayIndex(d) { return (toJ(d).getUTCDay() + 6) % 7; } // 0=月 … 6=日
function addSeconds(d, s) { return new Date(new Date(d).getTime() + s * 1000); }
function secondsBetween(a, b) { return (new Date(b).getTime() - new Date(a).getTime()) / 1000; }

/** その日の HH:MM を Date にする（JST） */
function atTime(d, s) {
  const j = toJ(d);
  const m = minutesOf(s);
  return new Date(Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate(), Math.floor(m / 60), m % 60) - JST);
}

/** 持ち出す時間帯に入っているか。start > end は日をまたぐ（曜日は start 側の日） */
function inWindow(d, { days, start, end }) {
  const now = minutesOfDay(d);
  const s = minutesOf(start), e = minutesOf(end);
  const wd = weekdayIndex(d);
  if (s <= e) return days[wd] === '1' && now >= s && now < e;
  if (now >= s) return days[wd] === '1';
  if (now < e) return days[(wd + 6) % 7] === '1';
  return false;
}

const round1 = (x) => Math.round(x * 10) / 10;

module.exports = { iso, dateStr, hhmm, minutesOf, minutesOfDay, weekdayIndex, addSeconds, secondsBetween, atTime, inWindow, round1 };
