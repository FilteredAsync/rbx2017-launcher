'use strict';

// Miner's Haven (the public 2019 source release).
//
// "saves" has to stay for good: a place converted without it does not see the
// bases saved with it and goes on from the last one before. The times are kept
// in a list of their own, so those bases are back once the fix is, but not for
// a player who played in between: the newest save counts.

const lines = (...parts) => parts.join('\n');
const NEW_TIMES = 'game:GetService("DataStoreService"):GetOrderedDataStore(tostring(Player.userId),"PlayerSaveTimes2r"..Suffix)';

module.exports = {
  game: 'Miner\'s Haven',
  marks: ['function Saving.LoadData(Player, Slot)', 'function GetSpecialChatColor(speakerName)', 'MODULES.Tycoon.getTycoon(localPlayer)'],
  scripts: [
    // 2017 has no translators: without one the game uses its own texts.
    { name: 'texts without a translator', pairs: [['game.LocalizationService:GetTranslatorForPlayer(game.Players.LocalPlayer)', '(nil)']] },
    // Tags is a hidden property of every object in 2017, so the child of that name was not found.
    { name: 'shop tags', all: true, pairs: [['Button.Tags.', 'Button:FindFirstChild("Tags").']] },
    // The placement module of this copy lacks two functions and the hitbox clone, and 2017 has no Beam: a thin part shows the way.
    { name: 'tutorial',
      pairs: [
        ['PLACEMENT = require(repStorage.PlacementModule)', lines(
          'PLACEMENT = {',
          '\t\tisPlacing = function() return MODULES.Placement.placing end,',
          '\t\tgetCurrentPlacingItems = function()',
          '\t\t\tlocal found, tycoon = {}, MODULES.Tycoon.getTycoon(localPlayer)',
          '\t\t\tfor _, m in ipairs(tycoon and tycoon:GetChildren() or {}) do if m:IsA("Model") and m:FindFirstChild("LocalItem") then found[#found + 1] = m end end',
          '\t\t\treturn found',
          '\t\tend,',
          '\t}',
        )],
        ['local beam = script.BeamPart.Beam:Clone()', lines(
          'local bar = Instance.new("Part")',
          '\tbar.Anchored = true',
          '\tbar.CanCollide = false',
          '\tbar.Material = "Neon"',
          '\tbar.BrickColor = BrickColor.new("Bright green")',
          '\tbar.Transparency = 1',
          '\tbar.Parent = beamOrigin',
          '\tlocal beam = {Color = ColorSequence.new(Color3.new(1, 1, 1)), Destroy = function() bar:Destroy() end}',
        )],
        ['\t\tlocal choice = func(self)\n', lines(
          '\t\tlocal choice = func(self)',
          '\t\tlocal from, to = beamOrigin.CFrame:pointToWorldSpace(a0.Position), beamOrigin.CFrame:pointToWorldSpace(a1.Position)',
          '\t\tbar.Transparency = type(choice) == "number" and choice or 1',
          '\t\tif (to - from).magnitude > 1 then',
          '\t\t\tbar.Size = Vector3.new(0.6, 0.2, (to - from).magnitude)',
          '\t\t\tbar.CFrame = CFrame.new((from + to) / 2, to)',
          '\t\tend',
          '',
        )],
        ['local clone = model:FindFirstChild("HitboxClone")', 'local clone = model:FindFirstChild("HitboxClone") or model:FindFirstChild("Hitbox")'],
        ['v:FindFirstChild("HitboxClone") then', '(v:FindFirstChild("HitboxClone") or v:FindFirstChild("LocalItem")) then'],
        ['if dot == 1 then', 'if dot > 0.999 then'],
      ] },
    // 2017 cannot ask for a badge's picture: only the large picture is left out.
    { name: 'badge picture',
      pairs: [
        ['local badgeInfo = game:GetService("BadgeService"):GetBadgeInfoAsync(badgeId)',
          'local found, badgeInfo = pcall(function() return game:GetService("BadgeService"):GetBadgeInfoAsync(badgeId) end)\n\t\tif not found then return end'],
      ] },
    // Every save had a new key, once a minute for each player, and 2017 cannot
    // remove keys: the file on the server grew without end. Ten keys in turn
    // for each slot; older saves are still found under their old key. A save
    // that should be there but is not counts as a failed load ("Error
    // Loading!", with Load again), never as a new player.
    { name: 'saves',
      pairs: [
        ['DataStore:SetAsync(tostring(TimeStamp),Data)', 'DataStore:SetAsync("r"..TimeStamp % 10,Data)'],
        ['OrderedStore:SetAsync("s"..tostring(TimeStamp),TimeStamp)', `${NEW_TIMES}:SetAsync("r"..TimeStamp % 10,TimeStamp)`],
        ['local LastSave = GetMostRecentSaveTime(OrderedStore)', `local LastSave = math.max(GetMostRecentSaveTime(OrderedStore), GetMostRecentSaveTime(${NEW_TIMES}) or 0)`],
        ['Data = DataStore:GetAsync(tostring(LastSave))', 'Data = DataStore:GetAsync(tostring(LastSave)) or DataStore:GetAsync("r"..LastSave % 10)\n\t\t\tif Data == nil then error("The last save is missing") end'],
      ] },
    // Items with a Beam stopped at the missing class.
    { name: 'knowledge furnaces', pairs: [['local Beam = script.Beam:Clone()', 'local Beam = script:FindFirstChild("Beam") and script.Beam:Clone() or {}']] },
    { name: 'Arcane Lightning', all: true, pairs: [['script.Parent.BeamPart.Beam.', '(script.Parent.BeamPart:FindFirstChild("Beam") or {}).']] },
    // The game's own typos: + between texts ended the merchant's loop, and Multi is never set.
    { name: 'Masked Man restock', pairs: [['"The Masked Man has restocked " + Pronoun + " inventory!"', '"The Masked Man has restocked " .. Pronoun .. " inventory!"']] },
    // His window is only drawn anew when the number of things changes, and the
    // second stock of a day has the same number: old prices, dead buttons. And
    // if he restocks while the question is open, a yes must not buy the new thing.
    { name: 'Masked Man window',
      pairs: [
        ['workspace.Market.Timer.Changed:connect(CountDown)', 'workspace.Market.Timer.Changed:connect(function() if script.Parent.Visible then Refresh() end CountDown() end)'],
        ['local Cost = v.Item.Value.Cost.Value', 'local Offer = v.Item.Value\n\t\t\t\t\t\tlocal Cost = Offer.Cost.Value'],
        ['v.Button.BackgroundColor3 = Color3.fromRGB(0,0,0)', 'if v.Item.Value ~= Offer or not Offer.Parent then\n\t\t\t\t\t\t\tBuyDB = true\n\t\t\t\t\t\t\treturn false\n\t\t\t\t\t\tend\n\t\t\t\t\t\tv.Button.BackgroundColor3 = Color3.fromRGB(0,0,0)'],
      ] },
    { name: 'Sakura Garden', pairs: [['if Multi < 300 then', 'if multi < 300 then'], ['Multi = Multi + 1', 'multi = multi + 1']] },
    { name: 'Sakura Falls', pairs: [['if Multi < 400 then', 'if multi < 400 then'], ['Multi = Multi + 1', 'multi = multi + 1']] },
    // With a resizable window 2017's chat ends up 0 x 0 pixels big.
    { name: 'chat window', pairs: [['module.WindowResizable = true', 'module.WindowResizable = false']] },
  ],
};
