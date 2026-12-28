'use strict';

// Phantom Forces. Most of it is one server script ("server"); its own chat,
// votekick and shop are separate from the platform's.

module.exports = {
  game: 'Phantom Forces',
  marks: ['purchaseattrequest', 'startrollrequest', 'attachpricecalculator'],
  place: [
    // Lists of account numbers from Roblox: here they belong to other people.
    { name: 'no admins by number', kind: 'script', script: 'server', regex: true, find: '^adminlist = \\{[^}]*\\}', replace: 'adminlist = {}' },
    { name: 'no moderators by number', kind: 'script', script: 'server', regex: true, find: '^moderatorlist=\\{[^}]*\\}', replace: 'moderatorlist={}' },
    { name: 'no admins by number (screen)', kind: 'script', script: 'Framework', regex: true, find: 'local adminlist = \\{[^}]*\\}', replace: 'local adminlist = {}' },
    { name: 'no moderators by number (screen)', kind: 'script', script: 'Framework', regex: true, find: 'local moderatorlist = \\{[^}]*\\}', replace: 'local moderatorlist = {}' },
    // An old admin tool with names for owners; anybody can register those here.
    { name: 'old admin tool', kind: 'remove', at: 'Workspace', className: 'Script', objectName: 'Kohl\'s Admin*' },
  ],
  scripts: [
    // adminlist[...] is nil, never false, so everybody had every command.
    { name: 'admin commands', pairs: [
      ['\t\t\tif isAdmin == false then\n\t\t\t\tnonadmin[cmd](\n\t\t\t\t\tunpack(params)\t\t\n\t\t\t\t)\n\t\t\t\treturn\n\t\t\tend',
        '\t\t\tif not isAdmin then\n\t\t\t\tif nonadmin[cmd] then nonadmin[cmd](unpack(params)) end\n\t\t\t\treturn\n\t\t\tend'],
    ] },
    // "No" counted as a yes, old votes were never cleared, a wrong name stopped
    // the script, and a kicked player could come straight back.
    { name: 'votekick', pairs: [
      ['\tnetwork:add("votefromUI", function(voter)\n\t\tif votekick.isvoting then',
        '\tnetwork:add("votefromUI", function(voter, votecard)\n\t\tif votekick.isvoting then\n\t\t\tif votecard ~= "yes" then votekick.voted[voter.Name] = voter.Name return end'],
      ['\tfor i,v in pairs(votekick.voted) do\n\t\tv = nil\n\tend', '\tvotekick.voted = {}'],
      ['\t\t\t\tlocal player = game:GetService("Players"):FindFirstChild(name)\n\t\t\t\tlocal curtick = tick()\n',
        '\t\t\t\tlocal player = name and game:GetService("Players"):FindFirstChild(name)\n\t\t\t\tif not player then return end\n\t\t\t\tlocal curtick = tick()\n'],
      ['votekick.votedout[votekick.player.UserId] = votekick.votedout[votekick.player.UserId]', 'votekick.votedout[votekick.player.UserId] = true'],
      ['votekick.player:Kick("You have been votekicked out of this server!")', 'pcall(function() votekick.player:Kick("You have been votekicked out of this server!") end)'],
      ['\t\tif votekick.voted[player.UserId] then', '\t\tif votekick.votedout[player.UserId] then'],
    ] },
    // The team saw a mark over the spotter instead of the enemies, and it
    // stayed: spawn() is this script's own function that spawns a player.
    { name: 'spotting', pairs: [
      ['\t\t\t\tnetwork:send(v,"spotplayer",player)\n\t\t\t\tspawn(function()\n\t\t\t\t\twait(10)\n\t\t\t\t\tnetwork:send(v,"unspotplayer",player)\n\t\t\t\tend)\n\t\t\tend\n\t\tend',
        '\t\t\t\tfor _,enemy in pairs(list) do if enemy.Parent then network:send(v,"spotplayer",enemy) end end\n\t\t\tend\n\t\tend\n'
        + '\t\tfor _,enemy in pairs(list) do if enemy.Parent then network:send(enemy,"spotplayer",enemy) end end\n'
        + '\t\tdelay(10,function()\n\t\t\tfor _,enemy in pairs(list) do network:bounce("unspotplayer",enemy) end\n\t\tend)'],
    ] },
    // The menu adds up one price per attachment that is still locked; the
    // server took one price for everything on the gun, owned or not.
    { name: 'attachment prices', pairs: [
      ['\t\tlocal price\t\t\t=attachpricecalculator(unlockkills-gunkills)', [
        '\t\tlocal price = 0',
        '\t\tfor Type, Name in pairs(attachments) do',
        '\t\t\tlocal own = gundata.attachments[Type] and gundata.attachments[Type][Name]',
        '\t\t\tlocal need = own and own.unlockkills or infodata[Name] and infodata[Name].unlockkills',
        '\t\t\tif Name ~= "" and need and need > gunkills and not (pdata.unlocks[curwep] and pdata.unlocks[curwep][Name]) then',
        '\t\t\t\tprice = price + attachpricecalculator(need - gunkills)',
        '\t\t\tend',
        '\t\tend',
      ].join('\n')],
    ] },
    // A case and a key were never used up, and none was needed at all. The
    // amount came from the client: minus one gave money.
    { name: 'cases and keys', pairs: [
      ['\t\tlocal casedata = bigcaselist[case]\n\t\tlocal skinamount = 0\n', [
        '\t\tlocal casedata = bigcaselist[case]',
        '\t\tfor _, kind in pairs({"Case", "Case Key"}) do',
        '\t\t\tlocal have = false',
        '\t\t\tfor _, Data in pairs(pdata.settings.inventorydata or {}) do',
        '\t\t\t\tif Data.Name == case and Data.Type == kind then have = true end',
        '\t\t\tend',
        '\t\t\tif not have then return end',
        '\t\tend',
        '\t\tlocal skinamount = 0',
        '',
      ].join('\n')],
      ['\t\tfor Index, Data in pairs(pdata.settings.inventorydata) do \n\t\t\tif Index == case and (Data.Type == "Case" or Data.Type == "Case Key") then\n\t\t\t\tpdata.settings.inventorydata[Index] = nil\n\t\t\t\tbreak\n\t\t\tend\n\t\tend', [
        '\t\tfor _, kind in pairs({"Case", "Case Key"}) do',
        '\t\t\tfor Index, Data in pairs(pdata.settings.inventorydata) do',
        '\t\t\t\tif Data.Name == case and Data.Type == kind then',
        '\t\t\t\t\ttable.remove(pdata.settings.inventorydata, Index)',
        '\t\t\t\t\tbreak',
        '\t\t\t\tend',
        '\t\t\tend',
        '\t\tend',
      ].join('\n')],
      ['\tnetwork:add("purchasecaserequest",function(player, case, quantity, wep)\n', '\tnetwork:add("purchasecaserequest",function(player, case, quantity, wep)\n\t\tquantity = math.max(1, math.floor(tonumber(quantity) or 1))\n'],
      ['\tnetwork:add("purchasekeyrequest",function(player,case,quantity)\n', '\tnetwork:add("purchasekeyrequest",function(player,case,quantity)\n\t\tquantity = math.max(1, math.floor(tonumber(quantity) or 1))\n'],
      // the credits on the screen did not change
      ['\t\t\tpdata.stats.money = pdata.stats.money - casecost\n', '\t\t\tpdata.stats.money = pdata.stats.money - casecost\n\t\t\tnetwork:send(player,"updatemoney",pdata.stats.money)\n'],
      ['\t\t\tpdata.stats.money = pdata.stats.money - keycost\n', '\t\t\tpdata.stats.money = pdata.stats.money - keycost\n\t\t\tnetwork:send(player,"updatemoney",pdata.stats.money)\n'],
    ] },
    // The menu sends these three; any other name let a player set the own
    // money, kills and unlocks.
    { name: 'player data from the menu', pairs: [
      ['\tnetwork:add("updateplayerdata",updateplayerdata)', [
        '\tnetwork:add("updateplayerdata",function(player,value,group,key,...)',
        '\t\tif group == "settings" and (key == "optionsv2" or key == "classdata" or key == "gunloadoutdata") and select("#",...) == 0 then',
        '\t\t\tupdateplayerdata(player,value,group,key)',
        '\t\tend',
        '\tend)',
      ].join('\n')],
    ] },
    // The price turns negative for guns far below the player's rank.
    { name: 'guns already unlocked', pairs: [['\t\tlocal price\t\t\t=gunpricecalculator(gunrank-rank)\n', '\t\tlocal price\t\t\t=gunpricecalculator(gunrank-rank)\n\t\tif gunrank <= rank then return end\n']] },
    // The menu offers this pack as 60000 credits.
    { name: '60000 credits', pairs: [['[27310099]\t={money=50000}', '[27310099]\t={money=60000}']] },
    // The game's own chat went out as typed. A filter that fails or takes over
    // five seconds: the letters are hidden, the message still comes.
    { name: 'chat filter', pairs: [
      ['\tnetwork:add("chatted",function(chatter,msg,teamchat,cmd)\n', [
        '\tnetwork:add("chatted",function(chatter,msg,teamchat,cmd)',
        '\t\tif type(msg) ~= "string" then return end',
        '\t\tlocal clean',
        '\t\tcoroutine.wrap(function()',
        '\t\t\tlocal ok, text = pcall(function() return game:GetService("Chat"):FilterStringForBroadcast(msg, chatter) end)',
        '\t\t\tclean = ok and type(text) == "string" and text or msg:gsub("%S", "#")',
        '\t\tend)()',
        '\t\tlocal asked = tick()',
        '\t\twhile not clean and tick() - asked < 5 do wait() end',
        '\t\tmsg = clean or msg:gsub("%S", "#")',
        '',
      ].join('\n')],
      // clients could send chat and server lines to the others past the filter
      ['\t\tif key==getkey(player) then\n\t\t\tlocal listener=listeners[name]\n', '\t\tif key==getkey(player) then\n\t\t\tif name=="chatted" or name=="console" then return end\n\t\t\tlocal listener=listeners[name]\n'],
    ] },
    // The gun was out of the picture after a visit to the shop pages, or when a
    // frame took longer than about 30 ms.
    { name: 'gun in the menu', pairs: [
      ['\t\t\t\t\t--[[\n\t\t\t\t\tblackwhite.Enabled = loadfr.preview\n\t\t\t\t\tcamera:setmenucf("c1", stages.gunstage)\n\t\t\t\t\t]]', '\t\t\t\t\tcamera:setmenucf("c1", stages.gunstage) -- on, as on Roblox'],
      ['\t\t\t\t\twepspring.p = v3(0.0011, 0, 0)\n\t\t\t\tend', '\t\t\t\t\twepspring.p = v3(0.0011, 0, 0)\n\t\t\t\t\tif not rotate and wepmodel and wepmodel.PrimaryPart then movegun(c0) end\n\t\t\t\tend'],
    ] },
  ],
};
