'use strict';

const {createFilter} = require('./facedown-banish');

exports.register = api => {
  const {enabled, environment, hideFacedownBanishedCards} = api.config;
  if (enabled === false) return;
  if (enabled !== true || environment !== '1103' || typeof hideFacedownBanishedCards !== 'boolean') {
    throw new Error('Invalid legacy visibility policy');
  }
  api.hook('game_msg_filter', ({duelRule, publicHand}) => {
    if (duelRule !== 2 || !hideFacedownBanishedCards) return;
    if (publicHand) throw new Error('Public hand stream is incompatible');
    return createFilter();
  });
};
