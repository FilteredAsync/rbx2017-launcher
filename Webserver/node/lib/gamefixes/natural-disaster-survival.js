'use strict';

// Natural Disaster Survival.

const billboard = (name) => [
  `local billboard${name}Debounce = false\ngame.Workspace:WaitForChild('Billboard${name}'):WaitForChild('Board').Touched:connect(function(hit)\n\tif not billboardBalloonDebounce and hit`,
  `local billboard${name}Debounce = false\ngame.Workspace:WaitForChild('Billboard${name}'):WaitForChild('Board').Touched:connect(function(hit)\n\tif not billboard${name}Debounce and hit`,
];

module.exports = {
  game: 'Natural Disaster Survival',
  marks: ['billboardAppleDebounce', 'dataPersistanceSuccess', 'ClickedBalloon'],
  scripts: [
    // The saved number was only taken when the points answered, and then a wrong
    // variable went on: everybody started at 0. Points are no longer counted
    // back into survivals, they only guessed at them.
    { name: 'saved survivals', pairs: [
      ['\t\t\tif dataStoreSuccess and playerPointsReturn then', '\t\t\tif dataStoreSuccess and dataStoreReturn then'],
      ['if playerPointsSuccess~=nil and playerPointsSuccess~=nil and playerPointsSuccess~=nil then', 'if dataStoreSuccess~=nil then'],
      ['math.ceil(math.max(math.max(playerPointsWins, playerPointsWins), playerPointsWins))', 'math.ceil(dataStoreWins)'],
    ] },
    // An error here stopped the round for everybody.
    { name: 'points', all: true, pairs: [
      ['pointsservice:AwardPoints(userId,pointstoaward)', 'pcall(function() pointsservice:AwardPoints(userId,pointstoaward) end)'],
    ] },
    // Both looked at the balloon's pause, so one visit asked about ten times.
    { name: 'billboards', pairs: [billboard('Apple'), billboard('Compass')] },
  ],
};
