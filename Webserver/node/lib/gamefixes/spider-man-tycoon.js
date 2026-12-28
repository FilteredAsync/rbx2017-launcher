'use strict';

// Spider Man Tycoon. The tycoon kit is in the file four times, one per
// tycoon, so every fix hits four copies.

const lines = (...parts) => parts.join('\n');
const GEAR = 'Workspace.Zednov\'s Tycoon Kit.Put In Lighting And Ungroup';

// The seven spiders were made on the client of the player who used the tool,
// where their own script never ran: nobody else saw them and they stood still.
const SPIDERS = `-- Makes the spiders on the server, when the tool's LocalScript asks for them
local tool = script.Parent
-- Copies of a tool that already ran in Workspace have one
local release = tool:FindFirstChild("Release") or Instance.new("RemoteEvent")
release.Name = "Release"
release.Parent = tool
local last = 0
release.OnServerEvent:connect(function(player)
	local character = player.Character
	local human = character and character:FindFirstChild("Humanoid")
	-- A second less than the client waits, so a click right on time is not refused.
	if tool.Parent ~= character or not human or human.Health <= 0 or tick() - last < 24 then return end
	last = tick()
	for i = 1, 7 do
		local spider = Instance.new("Model")
		spider.Name = "Metatronic Spider"
		local torso = tool.Handle:Clone()
		for _, child in pairs(torso:GetChildren()) do if child:IsA("Script") or child:IsA("Fire") then child:Destroy() end end
		torso.Name = "Torso"
		torso.Transparency = 0
		torso.CanCollide = true
		torso.CFrame = CFrame.new(tool.Handle.Position + Vector3.new((math.random() - 0.5) * 15, math.random() * 3, (math.random() - 0.5) * 15))
		torso.Parent = spider
		local head = Instance.new("Part")
		head.Name = "Head"
		head.FormFactor = "Custom"
		head.Transparency = 1
		head.Size = Vector3.new(0.2, 0.2, 0.2)
		head.CFrame = torso.CFrame
		head.Parent = spider
		local neck = Instance.new("Weld")
		neck.Name = "Neck"
		neck.Part0 = torso
		neck.Part1 = head
		neck.Parent = torso
		local spiderHuman = Instance.new("Humanoid")
		spiderHuman.MaxHealth = 5
		spiderHuman.Health = 5
		spiderHuman.WalkSpeed = 20
		spiderHuman.Parent = spider
		local creator = Instance.new("ObjectValue")
		creator.Name = "creator"
		creator.Value = player
		creator.Parent = spider
		local brain = tool.LocalScript.Script:Clone()
		brain.Parent = spider
		brain.Disabled = false
		game:GetService("Debris"):AddItem(spider, math.random(20, 30))
		spider.Parent = workspace
	end
end)
`;

module.exports = {
  game: 'Spider Man Tycoon',
  marks: ['Metatronic Spider', 'MerelyWebSlinger', 'RedHyperbike'],
  scripts: [
    // The kit's tools belong in Lighting, where the weapon stands look for them; that step was never done.
    { name: 'weapons for the stands',
      pairs: [
        ['local BC = BrickColor', lines(
          'local BC = BrickColor',
          'local put = script.Parent:FindFirstChild("Put In Lighting And Ungroup")',
          'for _, tool in pairs(put and put:GetChildren() or {}) do',
          '\tif tool:IsA("Tool") then',
          '\t\tif game.Lighting:FindFirstChild(tool.Name) then tool:Destroy() else tool.Parent = game.Lighting end',
          '\tend',
          'end',
        )],
      ] },
    // All four tycoons had one colour, so one team. The copy kept for a new owner is made after this and has the colour too.
    // The spawn as well: the tycoon's own script has coloured it before this runs, and owners came back to life in other tycoons.
    { name: 'a colour for each tycoon',
      pairs: [
        ['\tTycoons[v.Name] = v:Clone()', lines(
          '\tfor _, number in ipairs({1019, 21, 24, 37}) do',
          '\t\tif not returnColorTaken(BC.new(number)) then',
          '\t\t\tv.TeamColor.Value = BC.new(number)',
          '\t\t\tv.DropColor.Value = BC.new(number)',
          '\t\t\tv.Essentials.Spawn.TeamColor = BC.new(number)',
          '\t\t\tv.Essentials.Spawn.BrickColor = BC.new(number)',
          '\t\t\tbreak',
          '\t\tend',
          '\tend',
          '\tTycoons[v.Name] = v:Clone()',
        )],
      ] },
    // Four leaderboards counted each death four times, and none counted a kill.
    { name: 'one leaderboard',
      pairs: [
        ['script.Parent = game.ServerScriptService', 'if game.ServerScriptService:FindFirstChild("LinkedLeaderboard") then script:Destroy() return end\nscript.Parent = game.ServerScriptService'],
        ['findFirstChild(Settings.LeaderboardSettings.KillsNames)', 'findFirstChild(Settings.LeaderboardSettings["KillsName"])'],
      ] },
    { name: 'spiders on the server', pairs: [['for i=1,amount do', 'sp:WaitForChild("Release"):FireServer()\n\t\t\t\t\tfor i=1,0 do']] },
    // Hats are Accessories now.
    { name: 'the suit takes hats off', pairs: [['(d[i].className == "Hat")', '(d[i].className == "Hat" or d[i].className == "Accessory")']] },
  ],
  place: [
    // The largest 64-bit number in the original: the first money ran over into minus 2.1 billion.
    { name: 'empty collectors', kind: 'property', className: 'IntValue', objectName: 'CurrencyToCollect', property: 'Value', value: '0' },
    { name: 'spiders on the server', kind: 'script', script: 'Vaccine', at: `${GEAR}.Metatronic Spider`, find: '[\\s\\S]+', regex: true, replace: SPIDERS },
    // Two scripts that copied themselves into everything they touched or found.
    { name: 'self-copying Spread', kind: 'remove', className: 'Script', objectName: 'Spread' },
    { name: 'self-copying Vaccine (sword)', kind: 'remove', className: 'Script', objectName: 'Vaccine', at: `${GEAR}.SpiderSword` },
    { name: 'self-copying Vaccine (web slinger)', kind: 'remove', className: 'Script', objectName: 'Vaccine', at: `${GEAR}.MerelyWebSlinger` },
  ],
};
