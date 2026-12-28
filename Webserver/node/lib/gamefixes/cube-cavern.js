'use strict';

// Cube Cavern. Its dungeons are reserved servers of the same place.

const lines = (...parts) => parts.join('\n');

module.exports = {
  game: 'Cube Cavern',
  marks: ['script.Parent.giveok.Value', 'script.Parent.g.CEN.safe.limit.Text', 'room.base.enterROOM.br2.Transparency'],
  place: [
    // Feedback and donations went to somebody's chat channel.
    { name: 'web hook', kind: 'script', script: 'ServerScript', regex: true, find: 'webHook\\.new\\("\\d{5,}","[^"]+"\\)', replace: 'webHook.new("","")' },
  ],
  scripts: [
    // The scripts look for the figure elsewhere. The garden the door in it opens
    // (room1) already stands in the lobby in this copy: the door did nothing.
    { name: 'donation text and garden door', pairs: [["bankhat=game:GetService'DataStoreService':GetDataStore'bankhat'--player hat banks", lines(
      "bankhat=game:GetService'DataStoreService':GetDataStore'bankhat'--player hat banks",
      'delay(0,function()',
      "\tlocal l=workspace:FindFirstChild'lobby'",
      "\tlocal n=l and l:FindFirstChild'new'",
      "\tlocal b=n and n:FindFirstChild'purebosshe'",
      '\tif b then b.Parent=l end',
      "\tlocal d=l and l:FindFirstChild'door7'",
      "\tif d and l:FindFirstChild'room1' then d.Name='bench' end",
      'end)',
    )]] },
    // A player without a list of hats paid and got nothing.
    { name: 'first hat', pairs: [['if plrhats and #plrhats < 81 then--hat limit', 'if not plrhats or #plrhats < 81 then--hat limit']] },
    // A second player's arrival counted as "next floor".
    { name: 'first floor', pairs: [['\telseif not got and script.Parent.giveok.Value then', '\telseif fun~=3 and not got and script.Parent.giveok.Value then']] },
    // When no server is free the screen stayed black: send the players back.
    { name: 'dungeon cannot start', pairs: [
      ['--door .875,.125\n', lines(
        'local function startDungeon(plr,dta)',
        "\tlocal ts=game:GetService'TeleportService'",
        '\tlocal function back(v) if v.Parent then ts:Teleport(game.PlaceId,v) end end',
        '\tfor _,v in pairs(plr)do',
        '\t\tlocal c c=v.OnTeleport:connect(function(state)',
        '\t\t\tif state~=Enum.TeleportState.Failed then return end',
        '\t\t\tc:disconnect()',
        '\t\t\twait(4)',
        '\t\t\tback(v)',
        '\t\tend)',
        '\t\tdelay(60,function()c:disconnect()end)',
        '\tend',
        '\tlocal ok,code=pcall(function()return ts:ReserveServer(game.PlaceId)end)',
        '\twait(2)',
        "\tif ok then ts:TeleportToPrivateServer(game.PlaceId,code,plr,'',dta)",
        '\telse for _,v in pairs(plr)do back(v)end end',
        'end',
        '',
        '--door .875,.125',
        '',
      )],
      ["\t\tlocal code = game:GetService'TeleportService':ReserveServer(game.PlaceId)wait(2)\n\t\tgame:GetService'TeleportService':TeleportToPrivateServer(game.PlaceId,code,plr,'',dta)", '\t\tstartDungeon(plr,dta)'],
      ["\nlocal code = game:GetService'TeleportService':ReserveServer(game.PlaceId)wait(2)\ngame:GetService'TeleportService':TeleportToPrivateServer(game.PlaceId,code,{h},'',dta)", '\nstartDungeon({h},dta)'],
    ] },
    // An empty safe kept the default text.
    { name: 'empty hat safe', pairs: [['\tfor i,v in pairs(dt)do\n\tlocal r=script.exsa:Clone()', "\tscript.Parent.g.CEN.safe.limit.Text=#dt..'/81 hats stored.'\n\tfor i,v in pairs(dt)do\n\tlocal r=script.exsa:Clone()"]] },
    // Anybody could put any text on the board in every lobby: only what was paid for,
    // through the filter. If that fails, the paid message can be sent again for nothing.
    { name: 'message board', pairs: [
      ["script.Parent.msgbd.OnServerEvent:connect(function(plr,pro)\n\tif pro then\n\t\tgds:UpdateAsync('test',function()return {plr.Name,pro} end)\n\telse\n", lines(
        'paidmsg={}',
        'script.Parent.msgbd.OnServerEvent:connect(function(plr,pro)',
        '\tlocal paid=paidmsg[plr.userId]or 0',
        '\tif pro then',
        "\t\tif paid<1 or type(pro)~='string' then return end",
        '\t\tpaidmsg[plr.userId]=paid-1',
        '\t\tpro=string.sub(pro,1,150)',
        "\t\tif not utf8.len(pro) then pro=string.gsub(pro,'[\\194-\\244][\\128-\\191]*$','') end--half a letter at the cut",
        '\t\tlocal ok=pcall(function()',
        "\t\t\tlocal txt=game:GetService'Chat':FilterStringForBroadcast(pro,plr)",
        "\t\t\tgds:SetAsync('test',{plr.Name,txt})",
        '\t\tend)',
        '\t\tif not ok then paidmsg[plr.userId]=(paidmsg[plr.userId]or 0)+1 end',
        '\telseif paid>0 then',
        '\t\tscript.Parent.msgbd:FireClient(plr,true)',
        '\telse',
        '',
      )],
      // an unreadable message stopped the script before the purchases
      ["\tupdate(gds:GetAsync('test'))\n", "\tpcall(function()update(gds:GetAsync('test'))end)\n"],
      ['\t\t\tscript.Parent.msgbd:FireClient(player,true)\n', '\t\t\tpaidmsg[player.userId]=(paidmsg[player.userId]or 0)+1\n\t\t\tscript.Parent.msgbd:FireClient(player,true)\n'],
    ] },
    // GO only took a mouse click (or the gamepad), and under Wine the pointer can
    // stand still after the locked view of a dungeon.
    { name: 'title by key', pairs: [['script.Parent.g.UPL.start.MouseButton1Click:connect(function()\n\tscript.Parent.g.UPL.start.BTA.pressed.Value=true\nend)\n', lines(
      'script.Parent.g.UPL.start.MouseButton1Click:connect(function()',
      '\tscript.Parent.g.UPL.start.BTA.pressed.Value=true',
      'end)',
      "game:GetService'UserInputService'.InputBegan:connect(function(i)",
      "\tif (i.KeyCode==Enum.KeyCode.Return or i.KeyCode==Enum.KeyCode.Space) and workspace.CurrentCamera:FindFirstChild'LOGO' then",
      '\t\tscript.Parent.g.UPL.start.BTA.pressed.Value=true',
      '\tend',
      'end)',
      '',
    )]] },
    { name: 'no title after a dungeon', pairs: [["\telseif not data and not workspace.share.dus.Value then--plain ol' lobby\n", lines(
      "\telseif not data and not workspace.share.dus.Value then--plain ol' lobby",
      "\t\tdelay(0,function()game.Players.LocalPlayer.PlayerGui:WaitForChild'g':WaitForChild'UPL':WaitForChild'start':WaitForChild'BTA':WaitForChild'pressed'.Value=true end)",
      '',
    )]] },
    // Below 14 frames a second this became negative and turned the walking around
    // (never 0: the camera divides by it).
    { name: 'walking at a low frame rate', pairs: [['dbb=1-dbb*14\n', 'dbb=math.max(.05,1-dbb*14)\n']] },
  ],
};
