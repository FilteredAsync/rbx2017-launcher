'use strict';

// Lumber Tycoon 2.

const ON_BOARD = 'workspace:FindPartsInRegion3WithWhiteList(Region, {workspace.PlayerModels, workspace.LogModels}, 5000)';
const NOT_THE_MAP = 'workspace:FindPartsInRegion3WithIgnoreList(Region, ignoreList, 100)';

module.exports = {
  game: 'Lumber Tycoon 2',
  marks: ['FerryRunner', 'StoreAssetsLoaded', 'UntagInstance'],
  place: [
    { name: 'nobody is safe from a ban by name', kind: 'script', script: 'PlayerModeration', regex: true, find: 'if player and not \\(player\\.UserId == \\d+ or player\\.Name == "\\w+"\\) then', replace: 'if player then' },
    { name: 'no extra tool by name', kind: 'script', script: '*Hax', regex: true, find: 'if player\\.Name == .* then', replace: 'if false then' },
  ],
  scripts: [
    { name: 'nobody wipes the saves of others', pairs: [['WipeMetaData.OnServerInvoke(player, loadOtherPlayerId)\n\treturn wipeMetaData(loadOtherPlayerId or player, player)', 'WipeMetaData.OnServerInvoke(player, loadOtherPlayerId)\n\treturn wipeMetaData(player)']] },
    // The ferry left once at most: its search named nearly the whole map as
    // "ignore", which took the server seconds each time and ran into the script
    // time limit. It now looks only at what can be on board.
    { name: 'ferry', all: true, pairs: [
      [`\t\t\tlocal parts = ${NOT_THE_MAP}\n\t\t\tnum = #parts`, `\t\t\tlocal parts = ${ON_BOARD}\n\t\t\tnum = 0`],
      [`\t\tlocal parts = ${NOT_THE_MAP}\n\t\tfor _, part in pairs(parts) do\n\t\t\tlocal seat`, `\t\tlocal parts = ${ON_BOARD}\n\t\tfor _, part in pairs(parts) do\n\t\t\tlocal seat`],
      ['\t\tif not game.Players:GetPlayerFromCharacter(v) then\n\t\t\ttable.insert(ignoreList, v)', '\t\tif game.Players:GetPlayerFromCharacter(v) then\n\t\t\ttable.insert(ignoreList, v)'],
      ['\tlocal ret = {}\n\tlocal ignoreList = {script.Parent}', '\tlocal ret = {}\n\tlocal ignoreList = {}'],
      [`\t\tlocal parts = ${NOT_THE_MAP}\n\t\tfor _, part in pairs(parts) do\n\t\t\tif not gottenModels`, '\t\tlocal parts = workspace:FindPartsInRegion3WithWhiteList(Region, ignoreList, 1000)\n\t\tfor _, part in pairs(parts) do\n\t\t\tif not gottenModels'],
    ] },
    // Leaving only saved a base that was loaded before, so a new player lost
    // everything since the last autosave (every 10 minutes). Never saved at
    // all: slot 1, but only when all slots were read and are empty.
    { name: 'save on leaving', pairs: [
      ['\tlocal ret, err = saveSlot(loadOtherPlayerId or player, slot, player, saveOtherVersion, destroyItems)\n', [
        '\tlocal ret, err = saveSlot(loadOtherPlayerId or player, slot, player, saveOtherVersion, destroyItems)',
        '\tif ret and not saveOtherVersion and (not loadOtherPlayerId or loadOtherPlayerId == player) then lastSlotLoad[player] = (not destroyItems) and slot or nil end',
        '',
      ].join('\n')],
      ['local metaData = {}\n', [
        'local metaData = {}',
        '',
        'function exitSlot(player)',
        '\tif lastSlotLoad[player] then return lastSlotLoad[player] end',
        '\tlocal slots = metaData[player.userId]',
        '\tif not slots then return nil end',
        '\tfor slot = 1, settings.numSaveSlots do',
        '\t\tif not slots[slot] or slots[slot].NumSaves ~= 0 then return nil end',
        '\tend',
        '\treturn 1',
        'end',
        '',
      ].join('\n')],
      ['\tlocal disallowGifts = false\n', '\tlocal disallowGifts = false\n\tlastSlotLoad[leavingPlayer] = exitSlot(leavingPlayer)\n'],
      ['\tfor _, leavingPlayer in pairs(game.Players:GetPlayers()) do\n', '\tfor _, leavingPlayer in pairs(game.Players:GetPlayers()) do\n\t\tlastSlotLoad[leavingPlayer] = exitSlot(leavingPlayer)\n'],
      // Who left is still in the list here, so the server kept what it knew of
      // his saves: back from another server it took his base for an empty slot
      // and wrote over it. A save that is still running needs that list to the
      // end: without it the new save was written, but nothing pointed to it.
      ['\tif not game.Players:FindFirstChild(leavingPlayer.Name) then\n', [
        '\tlocal till = tick() + 60',
        '\twhile currentlySavingOrLoading[leavingPlayer] and saveThreads > 0 and tick() < till do wait(0.2) end',
        '\tlocal back = game.Players:FindFirstChild(leavingPlayer.Name)',
        '\tif not back or back == leavingPlayer then',
        '',
      ].join('\n')],
      // the closing server waited for this save until it was killed
      ['\t\treturn false, "No data to save"', '\t\tsaveThreads = saveThreads - 1\n\t\treturn false, "No data to save"'],
    ] },
    // At the end of the countdown a message asked everybody without a ticket
    // to buy one, every few seconds, and closed the talk with the ferryman each
    // time: nobody could buy, and the ferry waited for ever.
    { name: 'ticket on the last call', pairs: [
      ['\t\t\tgame.ReplicatedStorage.Notices.SendUserNoticeRemote:FireClient(player, "You must buy a ticket', '\t\t\tlocal notice = game.ReplicatedStorage.Notices.SendUserNoticeRemote\n\t\t\tif player.IsChatting.Value > 1 then notice = {FireClient = function() end} end\n\t\t\tnotice:FireClient(player, "You must buy a ticket'],
    ] },
    // Who has a base was greeted as a new player when the saves came a moment
    // later than the greeting, and was not told to load it.
    { name: 'greeting waits for the saves', pairs: [
      ['doInstruction("Welcome")\n', 'local greetAt = tick()\nwhile script.Parent.DoOnboarding.Value and not (player:FindFirstChild("CurrentSaveSlot") and player.CurrentSaveSlot.Value > 0) and tick() - greetAt < 10 do wait(0.2) end\ndoInstruction("Welcome")\n'],
    ] },
    // By name, number and a group on Roblox: all of them other people here.
    { name: 'no admins by name', pairs: [['function getLevel(player)\n', 'function getLevel(player)\n\tdo return 0 end\n']] },
  ],
};
