'use strict';

// Murder Mystery 2. The items' models are not in the copy, the rounds are.

module.exports = {
  game: 'Murder Mystery 2',
  marks: ['MurdererDead', 'GetPlayerData_REMOTE', 'RandomCommonWeapon'],
  scripts: [
    // One map of the list lies in OldMaps: the script wanted to load it from
    // Roblox, got an error, and no round ever began.
    { name: 'map in OldMaps', all: true, pairs: [
      ['local FoundMap = game.ServerStorage.Maps:FindFirstChild(MapName)', 'local FoundMap = game.ServerStorage.Maps:FindFirstChild(MapName)'
        + ' local Old = not FoundMap and game.ServerStorage:FindFirstChild("OldMaps") and game.ServerStorage.OldMaps:FindFirstChild(MapName)'
        + ' if Old then Old.Parent = game.ServerStorage.Maps FoundMap = Old end'],
    ] },
    // The screen has to be made anew for each life, or its timer runs on. The
    // result then waits until the new screen's script listens.
    { name: 'a new screen each life', pairs: [
      ['GUI.Name = "MainGUI";', 'GUI.Name = "MainGUI"; GUI.ResetOnSpawn = true;'],
    ] },
    { name: 'result after the new screen', pairs: [
      ['GameVariables["GameMode"].Reward(GameVariables["PlayerData"],TimerData);', 'wait(4) GameVariables["GameMode"].Reward(GameVariables["PlayerData"],TimerData);'],
    ] },
    // The effects' modules are missing. With one equipped the knife's script
    // stopped there, and the murderer could not kill anybody.
    { name: 'knife without its effect', pairs: [
      ['require(Effects[EquippedEffect]["KnifeModule"])(script.Parent);', 'pcall(function() require(Effects[EquippedEffect]["KnifeModule"])(script.Parent) end);'],
    ] },
    { name: 'knife on the back without its effect', pairs: [
      ['require( Effects[EquippedEffect]["KnifeModule"] )(EquippedKnife);', 'pcall(function() require( Effects[EquippedEffect]["KnifeModule"] )(EquippedKnife) end);'],
    ] },
    { name: 'body without its effect', pairs: [
      ['require(Effects[EquippedEffect]["DeathModule"])(mode);', 'pcall(function() require(Effects[EquippedEffect]["DeathModule"])(mode) end);'],
    ] },
    { name: 'radio just bought', pairs: [
      ['game.ReplicatedStorage.GetRadio:FireClient();', 'game.ReplicatedStorage.GetRadio:FireClient(Player);'],
    ] },
    // The radio's window (computer and phone) asked only once whether the player
    // has a radio: play went on offering the pass until the next life.
    { name: 'radio window knows of the purchase', all: true, pairs: [
      ['game.ReplicatedStorage.GetRadio.OnClientEvent:connect(function()\n\t\tCanPlay = true;', 'game.ReplicatedStorage.GetRadio.OnClientEvent:connect(function()\n\t\tHasRadio = true; CanPlay = true;'],
    ] },
  ],
  place: [
    // One account name got every paid pack and was always the murderer.
    { name: 'no free packs by name', kind: 'script', script: 'DataModule', regex: true, find: 'if HasPass or Player\\.Name == "[^"]+" then', replace: 'if HasPass then' },
    { name: 'no Elite by name or number', kind: 'script', script: 'DataModule', regex: true, find: '^_G\\.ElitePlayers = \\{[^}]*\\}', replace: '_G.ElitePlayers = {}' },
    { name: 'no radio by name or number', kind: 'script', script: 'DataModule', regex: true, find: '^_G\\.RadioPlayers = \\{[^}]*\\}', replace: '_G.RadioPlayers = {}' },
    { name: 'no better chance by name', kind: 'script', script: 'Chance', regex: true, find: '\\(Player\\.Name=="[^"]+"and \\d+\\) or 1;', replace: '1;' },
  ],
};
