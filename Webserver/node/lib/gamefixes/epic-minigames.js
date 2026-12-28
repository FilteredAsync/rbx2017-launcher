'use strict';

// Epic Minigames.

module.exports = {
  game: 'Epic Minigames',
  marks: ['Black hole scramble', 'Deforestation dash', 'Desert dehydration'],
  scripts: [
    // The swords hand their module on to the players. Loaded by number, 2017
    // sends it without its text; inserted as a model it arrives whole.
    { name: 'swords', pairs: [
      ['local GLib = require(206209239)', 'local GLib = require(game:GetService(\'InsertService\'):LoadAsset(206209239):FindFirstChild(\'MainModule\',true))'],
    ] },
  ],
};
