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
    zone[sequence] = position === 1 || position === 4 ? 'up' :
      position === 2 || position === 8 || position === 10 ? 'down' : 'unknown';
  }

  visible(player, sequence) {
    return this.zone(player)[sequence] === 'up';
  }
}

function createFilter() {
  let zones;
  return payload => {
    if (payload[0] === 4) {
      zones = new RemovedZones();
      return;
    }
    // Keep opt-in streams closed until the binary transformations are installed.
    throw new Error('Visibility filter incomplete');
  };
}

module.exports = {createFilter, RemovedZones};
