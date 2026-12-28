'use strict';

// Theme Park Tycoon 2.

// Roblox does not hand out this ride's animation. Without one the game moves
// the ride with its older code. (Not for the Space rings: their old code breaks
// and stops every ride.)
const oldAnimation = (ride, asset) => {
  const reset = `\t\tresetFunc = "${ride}Reset",\n`;
  return [`${reset}\t\tanimAsset = "https://www.roblox.com/item.aspx?id=${asset}",\n`, `${reset}\t\t-- moved by ${ride}Animate\n`];
};

module.exports = {
  game: 'Theme Park Tycoon 2',
  marks: ['SShipAnimate', '_G.GetTycoonForPlayerName(playerName)'],
  place: [
    // Names anybody can take here (load and roll back saves, change money).
    { name: 'commands by name', kind: 'script', script: 'Chat', regex: true, find: 'if \\(player\\.Name == "[^"]+"(?: or player\\.Name == "[^"]+")+\\) then', replace: 'if (false) then' },
  ],
  scripts: [
    // Without its web service this script stopped, and the first error in a
    // park then ended that park's loop for good.
    { name: 'error log', pairs: [['\nanalytics:Init();\n', '\nif not pcall(function() analytics:Init() end) then analytics.enabled = false end;\n']] },
    { name: 'Teacups, Droptower and Swinging ship move', pairs: [
      oldAnimation('Teacups', 465032018),
      oldAnimation('Droptower', 465018201),
      oldAnimation('SShip', 482184333),
    ] },
  ],
};
