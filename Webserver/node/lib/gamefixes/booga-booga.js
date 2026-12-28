'use strict';

// Booga Booga. An "everything free" copy that carries a few foreign loaders.

// The 2017 chat window is not where the script looks: Chat.DestroyGuardFrame.Frame.
const chatVisible = (value) => `do local w = playerGui:FindFirstChild("Chat") w = w and w:FindFirstChild("Frame", true) if w then w.Visible = ${value} end end`;

module.exports = {
  game: 'Booga Booga',
  marks: ['Lurky Boi', 'Shelly Bag', 'Iron Turret Rubble'],
  passes: [5923413, 6268626],
  scripts: [
    // Every menu stopped at the chat line; the chat window also lay over the
    // menus, so it goes to the bottom left as in the game's own settings.
    { name: 'menus', all: true, pairs: [
      ['playerGui.Chat.Frame.Visible = true', chatVisible('true')],
      ['playerGui.Chat.Frame.Visible = false', chatVisible('false')],
      ['local mainGui = playerGui:WaitForChild("MainGui")\n', 'local mainGui = playerGui:WaitForChild("MainGui")\n'
        + 'spawn(function() while true do local w = playerGui:FindFirstChild("Chat") w = w and w:FindFirstChild("Frame", true) if w then w.Position = UDim2.new(0, 0, 1, -w.AbsoluteSize.Y) end wait(1) end end)\n'],
    ] },
    // The server moves the character to workspace.Critters after a second: who
    // took longer to load looped without a pause and froze.
    { name: 'freeze after PLAY', pairs: [
      ['repeat if not char.Parent then wait() end until char.Parent == workspace', 'repeat if not char.Parent then wait() end until char.Parent ~= nil'],
    ] },
    { name: 'bought chests and saving', pairs: [
      // 2017 never runs a tween on an object without a Parent
      ['CFrameValue.Value = newChest:GetPrimaryPartCFrame()\n', 'CFrameValue.Value = newChest:GetPrimaryPartCFrame()\nCFrameValue.Parent = newChest\n'],
      // the player list was sent before the new player was in it
      ['_G.sessionData[player.UserId] = data\n', '_G.sessionData[player.UserId] = data\nUpdatePlayerList()\n'],
      // switched the autosave off after the first one
      ['\t\tdataToSave.CanSave = false\n', '\t\t-- CanSave stays on: the autosave needs it\n'],
    ] },
    // "Logged-in on another server" stayed after a crash and refused the next join.
    // The server now gives a sign of life every 10 seconds; without one for 15 the
    // other server is gone. A refused join gets no data, so it has none to save,
    // and no longer clears the other one's mark.
    // Who comes back while his old connection is still being saved takes over the
    // living table: it is newer than the store, and the old one's end deleted it.
    { name: 'join after a crash', pairs: [
      ["        InGame:SetAsync(p.UserId, 0)\n", "        if not refusedJoin[p] then InGame:SetAsync(p.UserId, 0) end\n"],
      ["    if gameClosing then return end\n    SD(p)\n", "    leftAt[p.UserId] = tick()\n    if gameClosing then return end\n    SD(p)\n"],
      ["function LoadData(userId) -- their user id\n\tlocal IsInGame, p = InGame:GetAsync(userId), game.Players:GetPlayerByUserId(userId)\n", "refusedJoin = {}\n"
        + "newestPlayer = {} -- by UserId: the last Player object that joined with it\n"
        + "leftAt = {}\n"
        + "function OnOtherServer(userId)\n"
        + "\tlocal ok, alive = pcall(function() return InGame:GetAsync('alive'..userId) end)\n"
        + "\treturn ok and type(alive) == 'number' and os.time() - alive < 15\n"
        + "end\n"
        + "function SignOfLife(userId)\n"
        + "\tpcall(function() InGame:SetAsync('alive'..userId, os.time()) end)\n"
        + "end\n"
        + "spawn(function()\n"
        + "\twhile wait(10) and not gameClosing do\n"
        + "\t\tfor _,v in next,game.Players:GetPlayers() do\n"
        + "\t\t\tif _G.sessionData[v.UserId] and not refusedJoin[v] then\n"
        + "\t\t\t\tSignOfLife(v.UserId)\n"
        + "\t\t\tend\n"
        + "\t\tend\n"
        + "\tend\n"
        + "end)\n\n"
        + "function LoadData(p) -- the joining player\n"
        + "\tlocal userId = p.UserId\n"
        + "\tlocal living, left = _G.sessionData[userId], leftAt[userId]\n"
        + "\tnewestPlayer[userId], leftAt[userId] = p, nil\n"
        + "\tif living and tick() - (left or tick()) < 60 then\n"
        + "\t\tliving.hasSpawned = false\n"
        + "\t\tspawn(function() InGame:SetAsync(userId, 1) end)\n"
        // a window that connects before the old player is gone often shows only sky, for good
        + "\t\tdelay(30, function()\n"
        + "\t\t\tif p.Parent == game.Players and not p:FindFirstChild('DeviceType') then\n"
        + "\t\t\t\tp:Kick'Your last connection was still open. Please join again.'\n"
        + "\t\t\tend\n"
        + "\t\tend)\n"
        + "\t\treturn living\n"
        + "\tend\n"
        + "\t_G.sessionData[userId] = nil\n"
        + "\tlocal IsInGame = InGame:GetAsync(userId)\n"
        + "\tif p.Parent ~= game.Players then return end\n"],
      ["        if IsInGame and IsInGame == 1 then\n            p:Kick'Logged-in on another server, please re-join.'\n        elseif IsInGame and IsInGame == 0 then\n            InGame:SetAsync(userId, 1)\n",
        "        if IsInGame == 1 and OnOtherServer(userId) then\n            refusedJoin[p] = true\n            p:Kick'Logged-in on another server, please re-join.'\n            return\n        else\n            spawn(function() SignOfLife(userId) end)\n            InGame:SetAsync(userId, 1)\n"],
      ["local data = LoadData(player.UserId)\n", "local data = LoadData(player)\nif not data then return end\n"],
      // who left while his data was loading must not leave a table behind
      ["-- finalizing data\n", "-- finalizing data\nif player.Parent ~= game.Players or newestPlayer[player.UserId] ~= player then return end\n"],
      ["SaveData(player.UserId,_G.sessionData[player.UserId])\n_G.sessionData[player.UserId] = nil\n",
        "SaveData(player.UserId,_G.sessionData[player.UserId])\nif newestPlayer[player.UserId] == player then _G.sessionData[player.UserId] = nil end\n"],
      ["repeat sendData = _G.sessionData[player.UserId] if not sendData then wait() end\nuntil sendData\n", "repeat sendData = _G.sessionData[player.UserId] if not sendData then wait() end\nuntil sendData or player.Parent ~= game.Players\n"],
    ] },
    // At every spawn without the bag: only what is missing, nothing is taken away.
    { name: 'coins and mojo above the start sum', pairs: [
      ['_G.sessionData[player.UserId].coins = 900000', '_G.sessionData[player.UserId].coins = math.max(_G.sessionData[player.UserId].coins or 0, 900000)'],
      ['_G.sessionData[player.UserId].mojo = 45', '_G.sessionData[player.UserId].mojo = math.max(_G.sessionData[player.UserId].mojo or 0, 45)'],
    ] },
    { name: 'no foreign loader without a name', pairs: [
      ['require(Seat)', '-- nothing to load'],
    ] },
  ],
  place: [
    { name: 'the look chosen in the game', kind: 'property', className: 'StarterPlayer', property: 'LoadCharacterAppearance', value: 'false' },
    // Without a Health the script stopped where it leaves this rubble behind.
    { name: 'rubble of the iron turret', kind: 'add', at: 'ServerStorage.Rubble.Iron Turret Rubble',
      xml: '<Item class="IntValue"><Properties><string name="Name">Health</string><int name="Value">30</int></Properties></Item>' },
    // Code from a stranger's page and modules, run on the server.
    { name: 'no foreign loader', kind: 'remove', at: 'ServerScriptService', className: 'Script', objectName: 'Anti-Exploit Manager, Handler' },
    { name: 'no loadstring', kind: 'property', className: 'ServerScriptService', property: 'LoadStringEnabled', value: 'false' },
    { name: 'no web requests', kind: 'property', className: 'HttpService', property: 'HttpEnabled', value: 'false' },
  ],
};
