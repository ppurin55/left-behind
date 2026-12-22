'use strict';
// 重さの確定と差分（実装仕様書 9.2）
const { round1 } = require('./timeUtil');

function createWeightTracker({ clock, bus, settings }) {
  const state = { confirmed: null, candidate: null, candidateCount: 0, lastStableWeight: null, lastStable: false };
  let handlers = { registration: null, matcher: null };

  function setHandlers(h) { handlers = { ...handlers, ...h }; }

  /**
   * 差分なしで確定した時。サーバが止まっている間に取られた物を matcher に直してもらう。
   * 登録中は registration に渡す（ゼロ合わせの直後は、置いた物の重さが最初の確定値になることがあるため）
   */
  function steady(value, ts) {
    if (handlers.registration && handlers.registration.isActive()) handlers.registration.onSettled({ weight_g: round1(value), ts });
    else if (handlers.matcher) handlers.matcher.onSteady(value);
  }

  /** 登録が時間切れの直前の値で決まった時。その値を前回値にして、同じ変化を matcher に渡さない */
  function accept(value) { state.confirmed = value; state.candidate = null; state.candidateCount = 0; }

  function onReport(report) {
    state.lastStable = report.stable === true && report.weight_g != null;
    if (!state.lastStable) { state.candidateCount = 0; return; }
    const w = report.weight_g;
    state.lastStableWeight = w;
    const sg = settings.get('stable_g');
    if (state.candidate !== null && state.candidateCount > 0 && Math.abs(w - state.candidate) <= sg) {
      state.candidate = (state.candidate + w) / 2;
      state.candidateCount += 1;
    } else {
      state.candidate = w;
      state.candidateCount = 1;
    }
    if (state.candidateCount < 2) return;

    const value = state.candidate;
    state.candidateCount = 0;
    if (state.confirmed === null) { state.confirmed = value; steady(value, report.received_at); return; } // 起動直後・ゼロ合わせ直後

    const delta = value - state.confirmed;
    if (Math.abs(delta) < settings.get('tolerance_g')) { state.confirmed = value; steady(value, report.received_at); return; }
    state.confirmed = value;
    const ev = { weight_g: round1(value), delta_g: round1(delta), ts: report.received_at || clock.now() };
    bus.emit('weight.settled', ev);
    if (handlers.registration && handlers.registration.isActive()) handlers.registration.onSettled(ev);
    else if (handlers.matcher) handlers.matcher.onSettled(ev);
  }

  function reset() { state.confirmed = null; state.candidate = null; state.candidateCount = 0; state.lastStableWeight = null; }

  bus.on('report', onReport);
  return {
    onReport, setHandlers, reset, accept,
    confirmed: () => state.confirmed,
    current: () => ({ stable: state.lastStable, weight_g: state.lastStableWeight }),
    _state: state,
  };
}
module.exports = { createWeightTracker };
