'use strict';

// Coordinates are native controller/sequence pairs. No identities are retained.
class RemovedZones {
  constructor() {
    this.cards = [[], []];
  }

  zone(player) {
    if (player !== 0 && player !== 1) throw new Error('Invalid controller');
    return this.cards[player];
  }

  remove(player, sequence) {
    const zone = this.zone(player);
    if (sequence >= zone.length) throw new Error('Missing removed card');
    zone.splice(sequence, 1);
  }

  set(player, sequence, position) {
    const zone = this.zone(player);
    zone[sequence] = faceUp(position) ? 'up' :
      position === 2 || position === 8 || position === 10 ? 'down' : 'unknown';
  }

  visible(player, sequence) {
    return this.zone(player)[sequence] === 'up';
  }
}

const REMOVED = 0x20;

function check(condition) {
  if (!condition) throw new Error('Invalid game message structure');
}

// 0x1362 writes one word per flag, except counted lists, LINK (two)
// and reserved bit 20, which RefreshSingle sets without writing a word.
function validateRecord(record, flags) {
  check((flags & 3) === 3 && !(flags & ~0xffffff));
  let cursor = 8;
  for (let bit = 1; bit <= 0x800000; bit *= 2) {
    if (!(flags & bit) || bit === 0x100000) continue;
    if (bit & 0x38000) cursor += record.readUInt32LE(cursor) * 4;
    cursor += bit === 0x800000 ? 8 : 4;
  }
  check(cursor === record.length);
}

// RefreshRemoved and RefreshSingle always request CODE and POSITION.
// Opponent snapshots may instead contain zero-filled records of the original size.
function update(zones, data, single) {
  const player = data[1];
  let offset = single ? 4 : 3;
  check(data.length >= offset);
  if (data[2] !== REMOVED) return;
  const parts = [data.subarray(0, offset)];
  let sequence = single ? data[3] : 0;
  if (!single) zones.zone(player).length = 0;
  while (offset < data.length) {
    const length = data.readUInt32LE(offset);
    check(length >= 4 && length % 4 === 0 && offset + length <= data.length && sequence <= 255);
    let record = data.subarray(offset, offset + length);
    const flags = length === 4 ? 0 : record.readUInt32LE(4);
    if (!flags) {
      check(!record.subarray(4).some(Boolean));
      zones.set(player, sequence, 0);
    } else {
      validateRecord(record, flags);
      check(record[12] === player && record[13] === REMOVED && record[14] === sequence);
      zones.set(player, sequence, record[15]);
      if (!zones.visible(player, sequence)) {
        const hidden = Buffer.alloc(16);
        hidden.writeUInt32LE(16);
        hidden.writeUInt32LE(3, 4);
        record.copy(hidden, 12, 12, 16);
        record = hidden;
      }
    }
    parts.push(record);
    offset += length;
    sequence++;
  }
  if (single) check(parts.length === 2);
  return Buffer.concat(parts);
}

// Each option starts with code + controller/location/sequence. Keep every
// option and its index, including the already selected second group.
function options(zones, data, offset, size, groups = 1) {
  for (let group = 0; group < groups; group++) {
    const count = data.readUInt8(offset++);
    check(offset + count * size <= data.length);
    for (let i = 0; i < count; i++, offset += size) {
      if (data[offset + 5] !== REMOVED) continue;
      const position = data[offset + 7];
      const hasPosition = data[0] === 15 || data[0] === 26;
      if (!zones.visible(data[offset + 4], data[offset + 6]) || (hasPosition && !faceUp(position))) {
        data.writeUInt32LE(0, offset);
      }
    }
  }
  check(offset === data.length);
}

function faceUp(position) {
  return position === 1 || position === 4 || position === 5;
}

function createFilter() {
  let zones = new RemovedZones();
  let rebuilding = false;
  let received = 0;
  const filter = (data, reconnecting) => {
    check(data.length);
    if (rebuilding) check(reconnecting);
    switch (data[0]) {
      case 4: // START (also precedes the native reconnect snapshot)
        check(data.length === 19);
        zones = new RemovedZones();
        rebuilding = reconnecting;
        received = 0;
        break;
      case 50: // MOVE
        check(data.length === 17);
        if (data[6] === REMOVED) zones.remove(data[5], data[7]);
        if (data[10] === REMOVED) {
          check(data[11] === zones.zone(data[9]).length);
          zones.set(data[9], data[11], data[12]);
          if (!zones.visible(data[9], data[11])) data.writeUInt32LE(0, 1);
        }
        break;
      case 53: // POS_CHANGE
        check(data.length === 10);
        if (data[6] === REMOVED) {
          zones.set(data[5], data[7], data[9]);
          if (!zones.visible(data[5], data[7])) data.writeUInt32LE(0, 1);
        }
        break;
      case 6:
        if (rebuilding && data[2] === REMOVED) received |= 1 << data[1];
        return update(zones, data, false);
      case 7: return update(zones, data, true);
      case 15: // SELECT_CARD
      case 20: return options(zones, data, 5, 8); // SELECT_TRIBUTE
      case 26: return options(zones, data, 6, 8, 2); // SELECT_UNSELECT_CARD
      case 22: return options(zones, data, 6, 9); // SELECT_COUNTER
      case 23: return options(zones, data, 9, 11, 2); // SELECT_SUM
      case 25: return options(zones, data, 2, 7); // SORT_CARD
      case 31: return options(zones, data, 3, 7); // CONFIRM_CARDS
      case 160: // CARD_HINT
        check(data.length === 10);
        if (data[2] === REMOVED && !zones.visible(data[1], data[3])) data.writeUInt32LE(0, 6);
        break;
    }
  };
  filter.fieldFinish = () => {
    if (rebuilding) check(received === 3);
    rebuilding = false;
  };
  return filter;
}

module.exports = {createFilter, RemovedZones};
