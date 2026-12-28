'use strict';

// Retail Tycoon (version 1.1.7.4).

module.exports = {
  game: 'Retail Tycoon',
  marks: ['CalculateStorage.OnServerEvent:connect(function(Player,Tycoon)', 'StopStealingMyCode'],
  place: [
    // Admin powers and free passes for account names anybody can register here.
    { name: 'no admins by name', kind: 'script', script: 'BasicAdmin', regex: true, find: '^local AdminList = \\{[^}]*\\}', replace: 'local AdminList = {}' },
    { name: 'no admin by number', kind: 'script', script: 'BasicAdmin', regex: true, find: ' or Player\\.userId == \\d+ then', replace: ' then' },
    { name: 'no free passes by name', kind: 'script', script: 'TycoonFunctions', regex: true, find: 'or Player\\.Name == "[^"]+" or Player\\.Name == "[^"]+" then', replace: 'then' },
    { name: 'nobody may build in every shop', kind: 'remove', at: 'ServerStorage.Tycoon.Whitelist', className: 'BoolValue' },
  ],
  scripts: [
    // Custom icons and custom music are game passes, but were offered as
    // products: nothing was sold and the window came back for ever.
    { name: 'custom icon and music', pairs: [
      ['MarketService:PromptProductPurchase(Player,342636560)', 'MarketService:PromptPurchase(Player,342636560)'],
      ['MarketService:PromptProductPurchase(Player,381915850)', 'MarketService:PromptPurchase(Player,381915850)'],
    ] },
    // They took any shop from any player: only the owner and who may build there. Not Restock: every visitor
    // may help to fill up a shelf (the game has a window and a badge for it), and the goods stay the owner's.
    { name: 'other players\' shops', pairs: [
      ['RemoveCash.OnServerEvent:connect(function(Player,Amount,Reference)\n\tif Reference then\n', 'RemoveCash.OnServerEvent:connect(function(Player,Amount,Reference)\n\tif Reference then\n\t\tif not MayEdit(Player,GetTycoonFromItem(Reference)) then return end\n'],
      ['Remove.OnServerEvent:connect(function(Player,Item,SellPrice)', 'Remove.OnServerEvent:connect(function(Player,Item,SellPrice)\n\tif not MayEdit(Player,GetTycoonFromItem(Item)) then return end'],
      ['Flooring.OnServerEvent:connect(function(Player,Value,TileModel,Name)', 'Flooring.OnServerEvent:connect(function(Player,Value,TileModel,Name)\n\tif not MayEdit(Player,GetTycoonFromItem(TileModel)) then return end'],
      ['Ceiling.OnServerEvent:connect(function(Player,Value,TileModel,Name,SellPrice,Color) --SellPrice is also boolean rotate', 'Ceiling.OnServerEvent:connect(function(Player,Value,TileModel,Name,SellPrice,Color) --SellPrice is also boolean rotate\n\tif not MayEdit(Player,GetTycoonFromItem(TileModel)) then return end'],
      ['Wall.OnServerEvent:connect(function(Player,Value,Model,Name,CFrame,Color,SellPrice)', 'Wall.OnServerEvent:connect(function(Player,Value,Model,Name,CFrame,Color,SellPrice)\n\tif not MayEdit(Player,GetTycoonFromItem(Model)) then return end'],
      ['Furniture.OnServerEvent:connect(function(Player,Tycoon,TileModel,Rotation,Name,Color)', 'Furniture.OnServerEvent:connect(function(Player,Tycoon,TileModel,Rotation,Name,Color)\n\tif not MayEdit(Player,GetTycoonFromItem(TileModel)) then return end'],
      ['MoveFurniture.OnServerEvent:connect(function(Player,TileModel,Rotation,Item)', 'MoveFurniture.OnServerEvent:connect(function(Player,TileModel,Rotation,Item)\n\tif not MayEdit(Player,GetTycoonFromItem(Item)) then return end'],
      ['NewSign.OnServerEvent:connect(function(Player,Password,Tycoon,Name)', 'NewSign.OnServerEvent:connect(function(Player,Password,Tycoon,Name)\n\tif not MayEdit(Player,Tycoon) then return end'],
      ['SetWorker.OnServerEvent:connect(function(Player,Tycoon,Worker,Num)', 'SetWorker.OnServerEvent:connect(function(Player,Tycoon,Worker,Num)\n\tif not MayEdit(Player,Tycoon) then return end'],
      ['EditSupply.OnServerEvent:connect(function(Player,Password,Tycoon,Name,Change)', 'EditSupply.OnServerEvent:connect(function(Player,Password,Tycoon,Name,Change)\n\tif not MayEdit(Player,Tycoon) then return end'],
      ['SetAutoFill.OnServerEvent:connect(function(Player,Tycoon,Name,New)', 'SetAutoFill.OnServerEvent:connect(function(Player,Tycoon,Name,New)\n\tif not MayEdit(Player,Tycoon) then return end'],
      ['AddLand.OnServerEvent:connect(function(Player,Password,Tycoon,LandModel)', 'AddLand.OnServerEvent:connect(function(Player,Password,Tycoon,LandModel)\n\tif not MayEdit(Player,Tycoon) or LandModel.Parent ~= Tycoon.LandUpgrades then return end'],
      ['function NewParking.OnServerInvoke(Player,Tycoon,Name)', 'function NewParking.OnServerInvoke(Player,Tycoon,Name)\n\tif not MayEdit(Player,Tycoon) then return false end'],
      ['function NewStock.OnServerInvoke(Player,Tycoon,Item,Name)\n\tTycoon = GetTycoonFromItem(Item)', 'function NewStock.OnServerInvoke(Player,Tycoon,Item,Name)\n\tTycoon = GetTycoonFromItem(Item)\n\tif not MayEdit(Player,Tycoon) then return "Stock selection error" end'],
      ['EditIcon.OnServerEvent:connect(function(Player,Password,Tycoon,Id)', 'EditIcon.OnServerEvent:connect(function(Player,Password,Tycoon,Id)\n\tif not MayEdit(Player,Tycoon) then return end'],
      ['EditMusic.OnServerEvent:connect(function(Player,Password,Tycoon,Id)', 'EditMusic.OnServerEvent:connect(function(Player,Password,Tycoon,Id)\n\tif not MayEdit(Player,Tycoon) then return end'],
      ['EditTycoon.OnServerEvent:connect(function(Player,Tycoon,Name,New)', 'function MayEdit(Player,Tycoon)\n\treturn Tycoon and (Tycoon == GetTycoonFromPlayer(Player) or Tycoon:FindFirstChild("Whitelist") and Tycoon.Whitelist:FindFirstChild(Player.Name))\nend\n\n'
        + 'EditTycoon.OnServerEvent:connect(function(Player,Tycoon,Name,New)\n\tif not MayEdit(Player,Tycoon) then return end'],
    ] },
    // Loading a save cleared whichever shop was named, saving copied it.
    { name: 'save and load the own shop only', pairs: [
      ['SaveTycoon.OnServerEvent:connect(function(Player,Tycoon,SlotNum)', 'SaveTycoon.OnServerEvent:connect(function(Player,Tycoon,SlotNum)\n\tif Tycoon and Tycoon.Info.Owner.Value ~= Player.Name then return end'],
      ['LoadTycoon.OnServerEvent:connect(function(Player,Tycoon,SlotNum)', 'LoadTycoon.OnServerEvent:connect(function(Player,Tycoon,SlotNum)\n\tif Tycoon and Tycoon.Info.Owner.Value ~= Player.Name then return end'],
    ] },
  ],
};
