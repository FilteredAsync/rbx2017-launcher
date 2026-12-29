'use strict';

// Jailbreak: what the copy's own server scripts get wrong. The older Jailbreak
// patches are in lib/gamepatches.js and run before these.

const lines = (...parts) => parts.join('\n');

module.exports = {
  game: 'Jailbreak',
  marks: ['function em.GrenadeThrow(player, position, vector, force)', 'od36c30a.Anchored = true', 'ServerStorage.TrainTracks.DefaultPassenger'],
  place: [
    // Names anybody can take here (cash, items and teleports for anyone).
    { name: 'list of admins', kind: 'script', script: 'ServerConfig', regex: true, find: '^module\\.Admins = \\{[^}]*\\}', replace: 'module.Admins = {}' },
  ],
  scripts: [
    // Once a second and one pass check a minute; it asked 400 times a minute.
    { name: 'VIP chat tag', pairs: [
      ['\tlocal Speaker = ChatService:GetSpeaker(playerName)\n\tgame:GetService("RunService").Stepped:Connect(function()', lines(
        '\tlocal Speaker = ChatService:GetSpeaker(playerName)',
        '\tlocal vip, asked, drawn = false, 0, 0',
        '\tlocal connection',
        '\tconnection = game:GetService("RunService").Stepped:Connect(function()',
        '\t\tif not player or not player.Parent then connection:Disconnect() return end',
        '\t\tif tick() - drawn < 1 then return end',
        '\t\tdrawn = tick()',
        '\t\tif not vip and tick() - asked > 60 then',
        '\t\t\tasked = tick()',
        '\t\t\tspawn(function() vip = MarketplaceService:UserOwnsGamePassAsync(player.UserId, Settings.Gamepass.VIP.PassId) end)',
        '\t\tend',
      )],
      ['if MarketplaceService:UserOwnsGamePassAsync(player.UserId, Settings.Gamepass.VIP.PassId) or game:GetService("RunService"):IsStudio() then', 'if vip or game:GetService("RunService"):IsStudio() then'],
    ] },
    // The game sells OldPassId but looks for PassId.
    { name: 'game pass IDs', pairs: [
      ...[[708733775, 2070427], [708733699, 2068240], [739192969, 2219040], [739192687, 2218187], [892452203, 2725211]]
        .map(([old, now]) => [`OldPassId = ${old},\n\t\tPassId = ${now}`, `OldPassId = ${old},\n\t\tPassId = ${old}`]),
      ['OldPassId = 754984723, PassId = 2296901', 'OldPassId = 754984723, PassId = 754984723'],
    ] },
    // The bank pays 10,000 without the bag and paid 3,000 with it.
    { name: 'Duffel Bag in the bank', pairs: [
      ['local maxMoney = hasDuffel and Settings.Gamepass.DuffelBag.Maximum or 10000', 'local maxMoney = math.max(hasDuffel and Settings.Gamepass.DuffelBag.Maximum or 0, 10000)'],
      ['UpgradeMaximum = Settings.Gamepass.DuffelBag.Maximum\n', 'UpgradeMaximum = math.max(Settings.Gamepass.DuffelBag.Maximum, 10000)\n'],
    ] },
    { name: 'small stores open again', pairs: [
      ['\tif StoreData.IsReady then\n\t\tStoreData.IsReady = false\n', '\tif StoreData.IsReady then\n\t\tStoreData.IsReady = false\n\t\tdelay(120, function() StoreData.IsReady = true end)\n'],
    ] },
    { name: 'ammo prices', pairs: [
      ['if playerData.money >= WeaponConfig[item].Price then', 'local price = item == "Rockets" and WeaponConfig.RocketLauncher.RocketPrice * WeaponConfig.RocketLauncher.MagSize or item == "Grenade" and WeaponConfig.Grenade.Price * WeaponConfig.Grenade.MagSize or WeaponConfig[item].Price if playerData.money >= price then'],
      ['playerData.money -= WeaponConfig[item].Price', 'playerData.money -= price'],
    ] },
    // The server had nothing for the client's explosion messages.
    { name: 'explosions', pairs: [['function em.GrenadeThrow(player, position, vector, force)', lines(
      'em.pi22nspl = em.EmitRocket',
      'local function blast(player, position, radius, damage)',
      '\tif typeof(position) ~= "Vector3" then return end',
      '\tfor _, other in pairs(Players:GetPlayers()) do',
      '\t\tlocal c = other.Character',
      '\t\tlocal h = c and c:FindFirstChildWhichIsA("Humanoid")',
      '\t\tlocal r = c and c:FindFirstChild("HumanoidRootPart")',
      '\t\tif h and r and other ~= player and other.Team ~= player.Team and h.Health > 0 then',
      '\t\t\tlocal d = (r.Position - position).magnitude',
      '\t\t\tif d < radius then h:TakeDamage(damage * (1 - d / radius)) end',
      '\t\tend',
      '\tend',
      'end',
      'function em.nx129pno(player, position) blast(player, position, 25, 100) end',
      'function em.xearyyk1(player, position) blast(player, position, 25, 120) end',
      'function em.GrenadeThrow(player, position, vector, force)',
    )]] },
    // The other players' clients do not expect "stack" here: they got an error
    // and saw no rocket and no grenade.
    { name: 'rockets and grenades of others', pairs: [
      ['"RocketLaunch", stack, position', '"RocketLaunch", position'],
      ['"GrenadeThrow", stack, position', '"GrenadeThrow", position'],
    ] },
    // Nobody can pick up what an officer drops, and its tag sits on a Model:
    // for a moment no circle worked on any client.
    { name: 'what officers drop', pairs: [
      ['CollectionService:AddTag(item.Model, "ItemDrop")', '-- (no "ItemDrop" tag: picking up is missing in this copy)'],
    ] },
    { name: 'guilty reset', pairs: [['playerState[player.UserId].guilty = false', 'playerState[player.UserId].guilty = { }']] },
    { name: 'taser on criminals', pairs: [
      ['if not GuiltyHandler:IsGuilty(target) and target.TeamValue.Value ~= Settings.Team.Criminal then return end', 'if not GuiltyHandler:IsGuilty(target) and target.Team ~= game:GetService("Teams").Criminal then return end'],
      ['if target.TeamValue.Value ~= Settings.Team.Prisoner and target.TeamValue.Value ~= Settings.Team.Criminal then return end', 'if target.TeamValue.Value ~= Settings.Team.Prisoner then return end'],
    ] },
    { name: 'gun damage', pairs: [
      ['local player2 = Players:GetPlayerFromCharacter(Part.Parent)', 'local player2 = Players:GetPlayerFromCharacter(Part.Parent) or Players:GetPlayerFromCharacter(Part.Parent.Parent) if not player2 or not equipped then return end'],
      ['if player2.TeamValue.Value == Settings.Team.Prisoner then', 'if player2.Team == game:GetService("Teams").Prisoner then'],
    ] },
    // The hats, masks and cloaks are in "Storage", the shield is called
    // ShieldSWAT everywhere else, and trousers have no ShirtTemplate.
    { name: 'things on the walls of the bases', all: true, pairs: [
      ['ServerStorage.Resource.Accessory', 'ServerStorage.Storage.Accessory'],
      ['model = model:Clone()\n', lines(
        'local hats = {PoliceHat = true, Helmet = true}',
        'for _, old in pairs(char:GetChildren()) do if old.Name == model.Name or hats[old.Name] and hats[model.Name] then old:Destroy() end end',
        'model = model:Clone()',
        '',
      )],
      ['AddItemToPlayerInventory(player, "Shield")', 'AddItemToPlayerInventory(player, "ShieldSWAT")'],
      ['clothing.ShirtTemplate = item.ShirtTemplate', 'local look = item.ClassName .. "Template" clothing[look] = item[look]'],
      ['elseif string.find(string.lower(giverItem.Value), "shirt") then\n', lines(
        'elseif string.find(string.lower(giverItem.Value), "shirt") then',
        '\t\t\tif giverItem.Value == "ShirtPolice" then',
        '\t\t\t\tlocal own = char:FindFirstChildWhichIsA("Shirt") or Instance.new("Shirt", char)',
        '\t\t\t\town.ShirtTemplate = ClothingFolder.ShirtPolice.ShirtTemplate',
        '\t\t\tend',
        '',
      )],
      ['elseif string.find(string.lower(giverItem.Value), "pants") then\n', lines(
        'elseif string.find(string.lower(giverItem.Value), "pants") then',
        '\t\t\tif giverItem.Value == "PantsPolice" then',
        '\t\t\t\tlocal own = char:FindFirstChildWhichIsA("Pants") or Instance.new("Pants", char)',
        '\t\t\t\town.PantsTemplate = ClothingFolder.PantsPolice.PantsTemplate',
        '\t\t\tend',
        '',
      )],
    ] },
    { name: 'riot shield', pairs: [['\tShield = {\n', '\tShieldSWAT = {\n']] },
    // The bosses' rifle asked its buyers for the SWAT pass as well.
    { name: 'rifle of the bosses', pairs: [
      ['if MarketplaceService:UserOwnsGamePassAsync(player.UserId, packetInfo.Gamepass) then', 'if MarketplaceService:UserOwnsGamePassAsync(player.UserId, packetInfo.Gamepass) or item == "Rifle" and MarketplaceService:UserOwnsGamePassAsync(player.UserId, Settings.Gamepass.BOSS.PassId) then'],
    ] },
    // One vehicle without a seat stopped the cleanup of all others.
    { name: 'vehicle cleanup', pairs: [
      ['if (tick() - vehicle.Seat.Depart.Value) > timeToDestroy then', 'if not vehicle:FindFirstChild("Seat") then vehicle.Parent = nil elseif (tick() - vehicle.Seat.Depart.Value) > timeToDestroy then'],
    ] },
    // Vehicles nobody used for 30 s were only taken out of the map: the list of
    // vehicles kept each one with its 120 parts, 14 MB more every minute, and
    // sent the whole list to every player who joined.
    { name: 'vehicles taken away', pairs: [
      ['\t\t\t\tpacket.Parent = nil\n\t\t\t\tvehicle.Parent = nil\n', lines(
        '\t\t\t\tlocal list = ServerConfig.VehicleState',
        '\t\t\t\tfor i = #list, 1, -1 do if list[i] == packet then table.remove(list, i) end end',
        '\t\t\t\tvehicle:Destroy()',
        '',
      )],
    ] },
    // Every door asked for each player 30 times a second, also for the ones who
    // had left: each time a thread that waits for ever, 25 MB a minute for the
    // first of them. And each player put all doors on the list once more.
    { name: 'doors of the secret bases', pairs: [
      ['\tmodule:SetupBase()\n\tfor i, v in pairs(module.Cache) do\n\t\tRunService.Stepped:Connect(function()\n\t\t\tlocal char = player.Character or player.CharacterAdded:Wait()\n', lines(
        '\tif #module.Cache == 0 then module:SetupBase() end',
        '\tfor i, v in pairs(module.Cache) do',
        '\t\tlocal connection',
        '\t\tconnection = RunService.Stepped:Connect(function()',
        '\t\t\tif not player.Parent then connection:Disconnect() return end',
        '\t\t\tlocal char = player.Character',
        '\t\t\tif not char then return end',
        '',
      )],
    ] },
    { name: 'passenger train track', pairs: [
      ['ServerStorage.TrainTracks.DefaultPassenger)', 'ServerStorage.TrainTracks:FindFirstChild("DefaultPassenger") or ServerStorage.TrainTracks.DefaultCargo)'],
    ] },
    // In 2017 a Weld does not move with an anchored part, a Motor6D does.
    { name: 'train wagons follow', pairs: [['od36c30a.Anchored = true', lines(
      'od36c30a.Anchored = true',
      'do',
      '\tlocal function swap(o)',
      '\t\tfor _, x in pairs(o:GetChildren()) do',
      '\t\t\tif x.ClassName == "Weld" and x.Part1 == od36c30a then',
      '\t\t\t\tlocal m = Instance.new("Motor6D")',
      '\t\t\t\tm.Part0 = x.Part0 m.Part1 = od36c30a m.C0 = x.C0 m.C1 = x.C1',
      '\t\t\t\tlocal par = x.Parent',
      '\t\t\t\tx:Destroy()',
      '\t\t\t\tm.Parent = par',
      '\t\t\telse',
      '\t\t\t\tswap(x)',
      '\t\t\tend',
      '\t\tend',
      '\tend',
      '\tswap(Fd1906d69c3)',
      'end',
    )]] },
  ],
  // The rent of a vehicle in the garage and the radio in the cars: the copy's
  // server has nothing for them.
  offSale: [437705749, 739192687],
};
