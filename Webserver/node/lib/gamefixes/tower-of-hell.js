'use strict';

// Tower of Hell (a remake).

module.exports = {
  game: 'Tower of Hell',
  marks: ['DoubleCoinsPass', 'KillBrickScript', 'MutatorScript'],
  // Double Coins, twice: no script hands them over
  offSale: [1116189837, 1116178637],
  place: [
    // A server script on the screen does not run in 2017: the clock stood still.
    { name: 'clock', kind: 'class', at: 'StarterGui.TimerGui', className: 'Script', objectName: 'Script', newClass: 'LocalScript' },
    { name: 'no admins by name', kind: 'script', script: 'AdminScript', regex: true, find: '^local Admins = \\{.*$', replace: 'local Admins = {}' },
    // A window and a remote with which everybody could set the own coins.
    { name: 'coin window', kind: 'remove', at: 'ServerScriptService', className: 'Script', objectName: 'StatChanger' },
    { name: 'coin remote', kind: 'remove', at: 'ReplicatedStorage', className: 'RemoteEvent', objectName: 'Stat' },
  ],
  scripts: [
    // It saved a value that does not exist, so coins were never kept.
    { name: 'saving', pairs: [
      ['DataStore:SetAsync(Player.UserId, Player.leaderstats.Yxles.Value)', 'if Loaded[Player] then DataStore:SetAsync(Player.UserId, Player.leaderstats.Coins.Value) end Loaded[Player] = nil'],
      ['\tlocal Data = DataStore:GetAsync(Player.UserId)', '\tlocal Data = DataStore:GetAsync(Player.UserId)\n\tLoaded[Player] = true'],
      ['local DataStore = DataStoreService:GetDataStore("Yxles")', 'local DataStore = DataStoreService:GetDataStore("Yxles")\nlocal Loaded = {}'],
    ] },
    // The prize came a minute early, and whoever finished in the last minute got none.
    { name: 'prize at the end', pairs: [
      ['Minutes.Changed:Connect(function()\n\tif Minutes.Value == 0 and Seconds.Value == 0 then\n\t\tif not Winners', [
        '-- a new round: who touched it after the prize has not finished this one',
        'TimerSpeed.Changed:Connect(function()',
        '\tif TimerSpeed.Value == 1 then Winners = {} end',
        'end)',
        '',
        'Seconds.Changed:Connect(function()',
        '\tif Minutes.Value <= 0 and Seconds.Value <= 0 then',
        '\t\tif not Winners',
      ].join('\n')],
    ] },
    { name: 'mutators', pairs: [
      // two more minutes also when it was switched off
      ['replicatedStorage.Minutes.Value = replicatedStorage.Minutes.Value + 2', 'if val then replicatedStorage.Minutes.Value = replicatedStorage.Minutes.Value + 2 end'],
      // the price came from the client
      ['mutatorEvent.OnServerEvent:Connect(function(player, mutator)\n', [
        'local prices = {["High Speed"]=100, ["Low Gravity"]=130, ["Invincibility"]=500, ["Negative"]=150, ["Foggy"]=150, ["Extra Time"]=50}',
        '',
        'mutatorEvent.OnServerEvent:Connect(function(player, wanted)',
        '\tlocal mutator = type(wanted) == "table" and {Name = wanted.Name, Price = prices[wanted.Name or ""]}',
        '\tif not mutator or not mutator.Price then return end',
        '',
      ].join('\n')],
    ] },
    // A player without a character stopped the rounds for good.
    { name: 'rounds', pairs: [
      ['if v.Character:FindFirstChild("Win") then', 'if v.Character and v.Character:FindFirstChild("Win") then'],
      ['v.Character.Torso.CFrame = WinTp.CFrame', 'local root = v.Character and v.Character:FindFirstChild("HumanoidRootPart")\n\t\t\tif root then root.CFrame = WinTp.CFrame end'],
    ] },
    // One more connection per brick every second, and Invincibility only counted for new ones.
    { name: 'kill bricks', pairs: [
      ['\t\t\tif MutatorsFolder.Invincibility.Value == false then\n\t\t\t\tv.Parent.Touched:Connect(function(hit)\n\t\t\t\t\tif hit.Parent:FindFirstChild("Humanoid") then',
        '\t\t\tif not Armed[v] then\n\t\t\t\tArmed[v] = true\n\t\t\t\tv.Parent.Touched:Connect(function(hit)\n\t\t\t\t\tif MutatorsFolder.Invincibility.Value == false and hit.Parent and hit.Parent:FindFirstChild("Humanoid") then'],
      ['local Tower = game.Workspace:WaitForChild("Tower")\n\nSeconds.Changed', 'local Tower = game.Workspace:WaitForChild("Tower")\nlocal Armed = {}\n\nSeconds.Changed'],
    ] },
    // A player without a picture stopped the list.
    { name: 'players on the height bar', pairs: [
      ['\tlocal content, isReady = playersService:GetUserThumbnailAsync(player.UserId, Enum.ThumbnailType.HeadShot, Enum.ThumbnailSize.Size420x420)\n\trepeat wait() until isReady\n\tclonedFrame.Thumbnail.Image = content', [
        '\tspawn(function()',
        '\t\tlocal ok, content = pcall(function() return (playersService:GetUserThumbnailAsync(player.UserId, Enum.ThumbnailType.HeadShot, Enum.ThumbnailSize.Size420x420)) end)',
        '\t\tif ok then clonedFrame.Thumbnail.Image = content end',
        '\tend)',
      ].join('\n')],
    ] },
    { name: 'no Double Coins button', pairs: [['id = 1116189837', 'script.Parent.Visible = false\nid = 1116189837']] },
    { name: 'no second Double Coins button', pairs: [['id = 1116178637', 'script.Parent.Visible = false\nid = 1116178637']] },
  ],
};
