'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, addMember, clock } = require('./helpers');
const { parseArp, normalizeMac } = require('../src/core/presence');

async function withPhone() {
  const s = setup();
  const A = addMember(s, 'A');
  s.net.up.add('192.168.1.20');
  s.net.macs.set('192.168.1.20', 'a:1b:2c:3d:4e:5f');
  await s.presence.registerPhone(A.id, '192.168.1.20', 'iPhone');
  await s.presence.sweep();
  return { s, A };
}

test('T30 扉が無ければ応答が無くても home のまま', async () => {
  const { s, A } = await withPhone();
  s.net.up.delete('192.168.1.20');
  for (let i = 0; i < 20; i++) { clock.advance(30); await s.presence.sweep(); }
  assert.equal(s.presence.stateOf(A.id), 'home');
});

test('T31 扉の後3分応答が無ければ away（扉イベント付き）', async () => {
  const { s, A } = await withPhone();
  clock.advance(10);
  const door = s.db.doorEvents.insert({ ts: require('../src/core/timeUtil').iso(clock.now()), source: 'dev', result: 'notified' });
  s.bus.emit('door.event', door);
  s.net.up.delete('192.168.1.20');
  clock.advance(90); await s.presence.sweep();
  assert.equal(s.presence.stateOf(A.id), 'home');
  clock.advance(91); await s.presence.sweep();
  assert.equal(s.presence.stateOf(A.id), 'away');
  const ch = s.of('presence.changed').at(-1);
  assert.equal(ch.door_event_id, door.id);
});

test('T32 away の人が応答したら home', async () => {
  const { s, A } = await withPhone();
  s.presence._state.byMember.get(A.id).state = 'away';
  await s.presence.sweep();
  assert.equal(s.presence.stateOf(A.id), 'home');
  assert.equal(s.of('presence.changed').at(-1).state, 'home');
});

test('T33 arp の省略された MAC をそろえる', () => {
  assert.equal(normalizeMac('0:1a:2:3b:4:5c'), '00:1a:02:3b:04:5c');
  const m = parseArp('? (192.168.1.5) at 0:1a:2:3b:4:5c on en0 ifscope [ethernet]\n? (192.168.1.6) at (incomplete) on en0');
  assert.equal(m.get('00:1a:02:3b:04:5c'), '192.168.1.5');
  assert.equal(m.size, 1);
});

test('スマホが登録されていない家族は unknown', async () => {
  const s = setup();
  const B = addMember(s, 'B');
  await s.presence.sweep();
  assert.equal(s.presence.stateOf(B.id), 'unknown');
});

test('IP が変わったら arp から直す', async () => {
  const { s } = await withPhone();
  s.net.macs.delete('192.168.1.20');
  s.net.macs.set('192.168.1.33', '0a:1b:2c:3d:4e:5f');
  await s.presence.sweep();
  assert.equal(s.db.phones.all()[0].last_ip, '192.168.1.33');
});

test('MAC が引けなければ登録しない', async () => {
  const s = setup();
  const A = addMember(s, 'A');
  await assert.rejects(s.presence.registerPhone(A.id, '192.168.1.99'), { code: 'mac_not_found' });
});
