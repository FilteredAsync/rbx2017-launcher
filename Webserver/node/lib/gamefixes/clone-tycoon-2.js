'use strict';

// Clone Tycoon 2.

const upgrade = (stat) => ({ name: `${stat.toLowerCase()} upgrades`, pairs: [
  [`d = script.Parent.Parent.Parent.Parent.CloneStats.${stat}.Value`, `d = script.Parent.Parent.Parent.Parent.CloneStats.${stat} -- the object, not a copy of its number`],
  ['\tif d < val then\n\t\td = val\n', '\tif d.Value < val then\n\t\td.Value = val\n'],
] });

module.exports = {
  game: 'Clone Tycoon 2',
  marks: ['PotionServerJobs', 'AddCodeToClaims', 'TycoonSetUp'],
  passes: [646477071, 646230062, 644290547],
  // a starter pack that gives nothing
  offSale: [487293440],
  place: [
    // These two came with a badge for beating a planet, and the planets are
    // other places of the author's. The line also let one person in by name.
    { name: 'items of the first planet', kind: 'script', script: '*CharacterAdded', regex: true, find: 'planet\\.Value = game:GetService\\("BadgeService"\\):UserHasBadge\\(p\\.UserId,1297071998\\)', replace: 'planet.Value = true' },
    { name: 'items of the second planet', kind: 'script', script: '*CharacterAdded', regex: true, find: 'planet2\\.Value = game:GetService\\("BadgeService"\\):UserHasBadge\\(p\\.UserId,1849668525\\).*$', replace: 'planet2.Value = true' },
    { name: 'no endless money by name', kind: 'script', script: 'GamepassHandler', regex: true, find: 'if p\\.Name == "\\w+" or p\\.Name == "\\w+" then', replace: 'if false then' },
    // The shop asked for passes as if they were products, and the 50 gems had the number of another thing.
    { name: 'pass buttons', kind: 'script', at: 'StarterGui.Screen.RobuxStoreGui.Holder.Gamepass.Frame1.TextButton', script: 'LocalScript', find: 'PromptProductPurchase(player,tonumber(script.Parent.ID.Value))', replace: 'PromptPurchase(player,tonumber(script.Parent.ID.Value))' },
    { name: '50 gems', kind: 'property', at: 'StarterGui.Screen.RobuxStoreGui.Holder.Gems.Frame1', className: 'StringValue', objectName: 'ID', property: 'Value', value: '1682093560' },
    // A server script on the screen does not run in 2017.
    { name: 'money at the clone machine', kind: 'class', at: 'StarterGui.MachineGui.Frame.CashText', className: 'Script', objectName: 'Script', newClass: 'LocalScript' },
  ],
  scripts: [
    // They changed a copy of the number, so every level did nothing.
    upgrade('Durability'),
    upgrade('Speed'),
    // The planet is a place we do not have; the jump never ended.
    { name: 'no jump to the planet', pairs: [
      ['local TeleportService = game:GetService("TeleportService")\nlocal debounce = false\nlocal player = game.Players.LocalPlayer\nscript.Parent.MouseButton1Click', [
        'local TeleportService = game:GetService("TeleportService")',
        'local debounce = false',
        'local player = game.Players.LocalPlayer',
        'script.Parent.Visible = false',
        'script.Parent.Parent.TextLabel.Text = "This planet is not here"',
        'script.Parent.Parent.Defeat.Visible = false',
        'script.Parent.MouseButton1Click',
      ].join('\n')],
    ] },
    // Loops without a wait: the whole server hung when the potion ran out.
    { name: 'wacky potion', pairs: [
      ['\t\twhile p.Backpack:findFirstChild("Sword") do p.Backpack.Sword.Multiplier.Value = 1 end', '\t\tif p.Backpack:findFirstChild("Sword") then p.Backpack.Sword.Multiplier.Value = 1 end'],
      ['\t\t\twhile p.Character:findFirstChild("Sword") do p.Backpack.Sword.Multiplier.Value = 1 end', '\t\t\tif p.Character:findFirstChild("Sword") then p.Character.Sword.Multiplier.Value = 1 end'],
    ] },
    // There is no such counter for gun clones, so the dead ones were still
    // counted as living: after 15 of them no machine made a clone any more.
    { name: 'dead gun clones', pairs: [
      ['KDStats.D[script.Parent.Type.Value]', 'KDStats.D:FindFirstChild(script.Parent.Type.Value) or {Value = 0}'],
    ] },
    // The server added whatever a client asked for. What the game itself asks
    // for: 40 gems per code, 2000 cash for a VIP's new game, one mined ore, and
    // ore back when the bag is full.
    { name: 'money and ore', pairs: [
      ['\tlocal c = p.leaderstats:findFirstChild(cName) or p.Inventory:findFirstChild(cName)\n\tif c then\n\t\tif r=="code" then\n\t\t\tc.Value = c.Value + 40\n\t\telse\n\t\t\tc.Value = c.Value + r\n\t\tend\n\tend', [
        '\tif r == "code" then',
        '\t\tfor _, claim in pairs(p.Claims:GetChildren()) do',
        '\t\t\tif claim.Value > 0 then',
        '\t\t\t\tp.leaderstats.Gems.Value = p.leaderstats.Gems.Value + claim.Value',
        '\t\t\t\tclaim.Value = 0',
        '\t\t\tend',
        '\t\tend',
        '\telseif cName == "Cash" then',
        '\t\tlocal cash = p.leaderstats.Cash',
        '\t\tif r == 2000 and p:FindFirstChild("VIPTag") and cash.Value < 2000 then cash.Value = cash.Value + 2000 end',
        '\telseif type(cName) == "string" and type(r) == "number" and r <= 1 then',
        '\t\tlocal c = p.Inventory:FindFirstChild(cName)',
        '\t\tif c then c.Value = c.Value + r end',
        '\tend',
      ].join('\n')],
    ] },
    { name: 'gem codes', pairs: [
      ['\tlocal u = Instance.new("IntValue",player.Claims)\n\tu.Name = code\n', [
        '\tlocal codes = {jumbo=1, ilovepizza=1, roadblocks=1, ["252525"]=1, upd8=1, sweet5=1, hula=1, babyface=1}',
        '\tif type(code) ~= "string" or not codes[code] or player.Claims:FindFirstChild(code) then return end',
        '\tlocal u = Instance.new("IntValue")',
        '\tu.Name = code',
        '\tu.Value = 40 -- not paid yet, see CurrencyGiver',
        '\tu.Parent = player.Claims',
        '',
      ].join('\n')],
    ] },
    { name: 'gem prices', pairs: [
      ['PurchaseGemItem.OnServerInvoke(player,price,nam)\n', 'PurchaseGemItem.OnServerInvoke(player,price,nam)\n\tlocal item = require(game.ServerScriptService.GemItems)[nam or ""]\n\tif not item then return false end\n\tprice = item[2]\n'],
    ] },
    { name: 'potion prices', pairs: [
      ['\tint.Value = int.Value - cost', [
        '\tlocal price = ({Random={"Coal",13}, Gravity={"Iron",8}, Wacky={"Gold",10}, Nightmare={"Diamonds",10}, Pace={"Diamonds",6}})[potionName or ""]',
        '\tint = price and p.Inventory:FindFirstChild(price[1])',
        '\tif not int or int.Value < price[2] then return end',
        '\tint.Value = int.Value - price[2]',
      ].join('\n')],
    ] },
  ],
};
