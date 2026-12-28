'use strict';

// Flood Escape.

module.exports = {
  game: 'Flood Escape',
  marks: ['ExtremeProgress', 'HasMapProduct', 'TrainingReaction'],
  scripts: [
    // The wall of winners asked for a player's sets to learn the name; there are none here.
    // So did the script that hands over "Choose A Map" (19194396): paid, never given.
    { name: 'names on the wall of winners', pairs: [
      ['game:service("InsertService"):GetUserSets(ID)', '{{Name = "My Models", CreatorName = game.Players:GetNameFromUserIdAsync(ID)}}'],
    ] },
    // Every 30 s it asked for the next ten and counted on even when there were none: "11:" for the first.
    // Now the numbers follow the page that is shown.
    { name: 'places on the wall of winners', pairs: [
      ['\tfor page=0,4 do', '\tlocal winsPage, endlessPage = 0, 0 for page=0,4 do'],
      ['local num=tostring(i+(page*10))\n\t\t\twinGui', 'local num=tostring(i+(winsPage*10))\n\t\t\twinGui'],
      ['local num=tostring(i+(page*10))\n\t\t\tendlessGui', 'local num=tostring(i+(endlessPage*10))\n\t\t\tendlessGui'],
      ['\t\t\twinsData:AdvanceToNextPageAsync()\n', '\t\t\twinsData:AdvanceToNextPageAsync() winsPage = winsPage + 1 end) pcall(function()\n'],
      ['\t\t\tendlessData:AdvanceToNextPageAsync()\n', '\t\t\tendlessData:AdvanceToNextPageAsync() endlessPage = endlessPage + 1\n'],
    ] },
  ],
  place: [
    // The people named here could kick, crash and reset others.
    { name: 'no moderators by name', kind: 'script', at: 'StarterGui.ScreenGui.Transition', script: 'Script', regex: true, find: '^local mods = \\{[^}]*\\}', replace: 'local mods = {}' },
  ],
};
