'use strict';

// The Normal Elevator: costumes, gear and lighting on the 2017 engine.

const lines = (...parts) => parts.join('\n');

// Leaf stretches a copy of the head's mesh; here the head is a Part with a
// SpecialMesh and not a MeshPart.
const headMesh = (part, mesh) => {
  const old = [
    `\t\t\t\tlocal ${mesh} = Instance.new("SpecialMesh", ${part})`,
    `\t\t\t\t${mesh}.MeshType = Enum.MeshType.FileMesh`,
    `\t\t\t\t${mesh}.MeshId = Head.MeshId`,
    `\t\t\t\t${mesh}.TextureId = Head.TextureID`,
    `\t\t\t\t${mesh}.Name = "Mesh"`,
    `\t\t\t\t${mesh}.Scale = Vector3.new(0.9,1,0.9)`,
  ];
  return [lines(...old), lines(
    `\t\t\t\tlocal ${mesh} = Head:FindFirstChildOfClass("SpecialMesh")`,
    `\t\t\t\tif ${mesh} then ${mesh} = ${mesh}:Clone() ${mesh}.Name = "Mesh" ${mesh}.Parent = ${part} else`,
    ...old.map((line) => line.replace(`local ${mesh}`, mesh)),
    '\t\t\t\tend',
  )];
};

const viewFrame = 'local v = Instance.new("Frame") v.Name = "View" v.BackgroundTransparency = 1 v.Size = UDim2.new(1, 0, 1, 0)';

// The server puts a resized body together again (Pump floor, Leech, costumes). When
// the old neck goes a moment before the new one arrives, the player's side sees no
// neck and dies: something else holds the head until then. It sits in the camera,
// because what a player puts into its own character reaches the server.
const NECK_GUARD = `local character = script.Parent
local humanoid = character:WaitForChild("Humanoid")
local hold

local function release(weld)
	if weld then weld:Destroy() end
end

character.DescendantRemoving:connect(function(joint)
	if joint.Name ~= "Neck" or not joint:IsA("Motor6D") or humanoid.Health <= 0 then return end
	if not joint.Part0 or not joint.Part1 then return end
	release(hold)
	local weld = Instance.new("Weld")
	weld.Name = "NeckHold"
	weld.Part0, weld.Part1, weld.C0, weld.C1 = joint.Part0, joint.Part1, joint.C0, joint.C1
	weld.Parent = workspace.CurrentCamera
	hold = weld
	delay(3, function() release(weld) end)
end)

humanoid.Died:connect(function() release(hold) end)
`;

module.exports = {
  game: 'The Normal Elevator',
  marks: ['Elevator.originalMaps', 'characterBodyColors = {', 'Data.youtubeIds'],
  place: [
    // Fixed Roblox accounts got the elevator's control panel and two passes;
    // here anybody can have such an ID.
    { name: 'control panel for fixed accounts', kind: 'script', script: 'Data', regex: true, find: '^local SpecialList = \\{[^}]*\\}', replace: 'local SpecialList = {}' },
    { name: 'passes for fixed accounts', kind: 'script', script: 'Data', regex: true, find: '^Data\\.youtubeIds = \\{[^}]*\\}', replace: 'Data.youtubeIds = {}' },
    { name: 'no death from a new body size', kind: 'add', parent: 'StarterCharacterScripts', scriptClass: 'LocalScript', scriptName: 'NeckGuard', source: NECK_GUARD },
  ],
  scripts: [
    { name: 'control panel for the creator ID', pairs: [['if (Player.UserId==game.CreatorId) then', 'if (false) then']] },
    // An error here stopped the rest of the player's start: coins, gear shop, own stats.
    { name: 'lighting', pairs: [[lines(
      '\t\t\t\t\t\tif (prop == "Enabled") then',
      '\t\t\t\t\t\t\tLighting[ins][prop] = value',
      '\t\t\t\t\t\tend',
      '\t\t\t\t\t\tif (Lighting[ins][prop]) then',
      '\t\t\t\t\t\t\tLighting[ins][prop] = value',
      '\t\t\t\t\t\tend',
    ), lines(
      '\t\t\t\t\t\tif (prop == "ClockTime") then Lighting.Instance:SetMinutesAfterMidnight(value * 60)',
      '\t\t\t\t\t\telse pcall(function() Lighting[ins][prop] = value end) end',
    )]] },
    { name: 'costume list', pairs: [[
      'characterBodyColors = {HeadColor3=Part.HeadColor3, LeftArmColor3=Part.LeftArmColor3, LeftLegColor3=Part.LeftLegColor3, RightArmColor3=Part.RightArmColor3, RightLegColor3=Part.RightLegColor3, TorsoColor3=Part.TorsoColor3}',
      'characterBodyColors = {HeadColor=Part.HeadColor, LeftArmColor=Part.LeftArmColor, LeftLegColor=Part.LeftLegColor, RightArmColor=Part.RightArmColor, RightLegColor=Part.RightLegColor, TorsoColor=Part.TorsoColor}',
    ]] },
    // In 2017 a new Size takes a part's joints away, so the wearer fell apart:
    // put them back (hats keep theirs inside their Handle).
    { name: 'costumes', pairs: [
      ['local function insertCostume(Costume, Character)', lines(
        'local function resizeKeep(part, size)',
        '\tif part.Size == size then return end',
        '\tlocal keep = {}',
        '\tlocal function look(parent)',
        '\t\tfor _, j in pairs(parent:GetChildren()) do',
        '\t\t\tif j:IsA("JointInstance") and (j.Part0 == part or j.Part1 == part) then',
        '\t\t\t\tkeep[#keep + 1] = {j:Clone(), j.Part0, j.Part1, parent}',
        '\t\t\tend',
        '\t\t\tlook(j)',
        '\t\tend',
        '\tend',
        '\tlook(part.Parent)',
        '\tpart.Size = size',
        '\tfor _, k in pairs(keep) do',
        '\t\tk[1].Part0 = k[2] k[1].Part1 = k[3] k[1].Parent = k[4]',
        '\tend',
        'end',
        '',
        'local function insertCostume(Costume, Character)',
        // Thin from the Leech, the body fell out of the map with the Deathspeaker on.
        '\tlocal hum = Character:FindFirstChildOfClass("Humanoid")',
        '\tfor _, n in pairs({"BodyWidthScale", "BodyDepthScale"}) do local v = hum and hum:FindFirstChild(n) if v and v.Value < 1 then v.Value = 1 wait() end end',
      )],
      ['realPart.Size = Part.Size', 'resizeKeep(realPart, Part.Size)'],
      ['Character:FindFirstChild(Part.Name).Size = Part.Size', 'resizeKeep(Character:FindFirstChild(Part.Name), Part.Size)'],
      ['Part.Size = partProperties[Part.Name].Size', 'resizeKeep(Part, partProperties[Part.Name].Size)'],
    ] },
    { name: 'The Chosen One setting', pairs: [['(Data.youtubeIds(Player.UserId)) then', '(Data.youtubeIds[Player.UserId]) then']] },
    { name: 'now playing', pairs: [
      ['local Network = _G.Local.Network', 'repeat wait() until _G.Local\nlocal Network = _G.Local.Network'],
      ['songName = MarketplaceService:GetProductInfo(tonumber(soundId), Enum.InfoType.Asset).Name', lines(
        'local ok, info = pcall(function() return MarketplaceService:GetProductInfo(tonumber(soundId), Enum.InfoType.Asset) end)',
        '\t\tsongName = ok and info and info.Name or Music.Name',
      )],
    ] },
    // A new head size kills in 2017, a bigger mesh does not.
    { name: 'Jawbreaker', pairs: [['charHead.Size = charHead.Size + Vector3.new(1.75,1.75,1.75)', lines(
      'local m = charHead:FindFirstChildOfClass("SpecialMesh")',
      '\t\t\t\t\t\t\tif m then m.Scale = m.Scale + Vector3.new(1.75,1.75,1.75) else charHead.Size = charHead.Size + Vector3.new(1.75,1.75,1.75) end',
    )]] },
    { name: 'Leaf: head', pairs: [headMesh('giraffeHead', 'giraffeMesh'), headMesh('fakeHead', 'fakeMesh')] },
    { name: 'Leaf: hats', all: true, pairs: [[
      'if (Hat.AccessoryType == Enum.AccessoryType.Hat) or (Hat.AccessoryType==Enum.AccessoryType.Face) or (Hat.AccessoryType==Enum.AccessoryType.Hair) or (Hat.AccessoryType==Enum.AccessoryType.Neck) then',
      'if (Hat.Handle:FindFirstChild("HatAttachment")) or (Hat.Handle:FindFirstChild("HairAttachment")) or (Hat.Handle:FindFirstChild("FaceFrontAttachment")) then',
    ]] },
    // Thinner than 0.3, the body is thrown far away by the next tool it holds.
    { name: 'Leech', pairs: [['for i = Width.Value, 0.1, -0.1 do', 'for i = Width.Value, 0.3, -0.1 do']] },
    // A 2017 character dies without its neck joint or HumanoidRootPart.
    { name: 'Dumb Juice', pairs: [
      ['if ( Motor ~= nil ) then', 'if ( Motor ~= nil and partName ~= "Head" and partName ~= "LowerTorso" ) then'],
      ['\n\t\t\tRootPart.Parent = nil;', '\n\t\t\t-- (the RootPart stays)'],
    ] },
    { name: 'artifact shop', pairs: [
      ['local selectedArtifact', lines(
        '-- 2017 has no ViewportFrame: a plain frame where one is missing',
        'for _, b in pairs(Artifacts:GetChildren()) do',
        `\tif b:IsA("GuiObject") and not b:FindFirstChild("View") then ${viewFrame} v.Parent = b end`,
        'end',
        `if not Preview:WaitForChild("Item"):FindFirstChild("View") then ${viewFrame} v.Parent = Preview.Item end`,
        'local selectedArtifact',
      )],
      ['Preview.Item.View.CurrentCamera = Camera', 'pcall(function() Preview.Item.View.CurrentCamera = Camera end)'],
      ['Artifact.View.CurrentCamera = Camera', 'pcall(function() Artifact.View.CurrentCamera = Camera end)'],
    ] },
    // TouchEnded comes for the limbs all the time and closed the shop at once.
    { name: 'artifact shop stays open', pairs: [[
      'Lobby.Model.Shop.ShopTrigger.TouchEnded:Connect(function(Hit)\n\tif (Hit.Parent == Player.Character) and',
      'Lobby.Model.Shop.ShopTrigger.TouchEnded:Connect(function(Hit)\n\tif (Hit.Name == "HumanoidRootPart") and (Hit.Parent == Player.Character) and',
    ]] },
    // Destroyed in the hand, the ball never says "Unequipped" and its power bar stayed.
    { name: 'basketball power bar', pairs: [[
      '\t\t\t\t\tBall.Event:FireClient(Player, "RemoveGui")\n\t\t\t\t\tBall:Destroy()',
      '\t\t\t\t\tBall.Parent = Player.Backpack\n\t\t\t\t\tgame.Debris:AddItem(Ball, 1)',
    ]] },
    // The fighters of the last time stayed in the list: with fewer than two players the
    // floor stopped the next time, and who stood in the ring was never brought back.
    { name: 'Pokemon floor again', pairs: [['\t--Get two battlers\n', '\tBattlers = {}\n\t--Get two battlers\n']] },
    // A fighter who left or died stopped the fight with an error, and the other one stood on
    // the field until the floor was gone. Who died is in the lobby again and stays there.
    { name: 'Pokemon floor: a fighter leaves', pairs: [
      ['\t--Choose pokemon\n\tchoosePokemon(1)\n', '\t--Choose pokemon\n\tlocal ok, err = pcall(function()\n\tchoosePokemon(1)\n'],
      ['\twait(3)\n\tfor num, Battler in pairs(Battlers) do\n\t\tif (Battler:IsA("Player")) then\n', lines(
        '\twait(3)',
        '\tend)',
        '\tif (not ok) then warn(err) end',
        '\tfor num, Battler in pairs(Battlers) do',
        '\t\tif (Battler:IsA("Player")) and (Functions:GetObjectFromTable(Elevator.Players, Battler)) then',
        // the glow of a Thunderbolt that was cut off
        '\t\t\tlocal root = Battler.Character and Battler.Character:FindFirstChild("HumanoidRootPart")',
        '\t\t\tfor _, n in pairs({"Bubble", "Bolts"}) do local e = root and root:FindFirstChild(n) if e then e:Destroy() end end',
        '',
      )],
    ] },
    // TweenService leaves a value without a parent alone, so the picture stayed bent.
    { name: 'Black Hole floor', pairs: [['distort.Value = 1\n', 'distort.Value = 1\ndistort.Parent = script\n']] },
  ],
  // The emote packs: Roblox does not hand out their animations. And "Add Music": its
  // button is hidden in this copy, and a bought song stopped the lift for everybody.
  offSale: [763806, 774123, 6130139, 12026246, 32478838],
};
