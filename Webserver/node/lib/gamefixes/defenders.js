'use strict';

// Defenders [Legacy].

const lines = (...parts) => parts.join('\n');

// 2017's table has none of these, and both libraries hand out the engine's own.
const TABLE_FUNCTIONS = [
  'Table.pack = function(...) return {n = select("#", ...), ...} end',
  'Table.find = function(t, v, i) for k = i or 1, #t do if t[k] == v then return k end end return nil end',
  'Table.create = function(n, v) local t = {} if v ~= nil then for k = 1, n do t[k] = v end end return t end',
  'Table.move = function(s, from, to, at, d) d = d or s for k = 0, to - from do d[at + k] = s[from + k] end return d end',
];

module.exports = {
  game: 'Defenders',
  marks: ['votingReplica.OnServerEvent:Connect(GameMain.VoteAdded)', 'function DataModule.ProfileLoaded(player: Player)'],
  scripts: [
    // The folder the shop takes its units from is empty in this copy: they
    // stand loose in Workspace, the right ones last. The Sentry has no head,
    // and a figure without a neck dies at once in 2017.
    { name: 'units back in their folder',
      pairs: [
        ['local Server = ServerStorage.Server\n\nlocal ReplicaServer = require(', lines(
          'local Server = ServerStorage.Server',
          'local Units = ReplicatedStorage.Assets.Units',
          '',
          'for _, name in ipairs({"Swordsman", "Spiketrap", "Skeleton", "Sentry", "Noob", "Mannequin", "Landmine", "Guesty", "Builderman", "Bomber"}) do',
          '\tlocal last',
          '\tfor _, model in ipairs(workspace:GetChildren()) do',
          '\t\tif model.Name == name and model:IsA("Model") then last = model end',
          '\tend',
          '\tif last and not Units:FindFirstChild(name) then last.Parent = Units end',
          'end',
          '',
          'local sentry = Units:FindFirstChild("Sentry")',
          'if sentry and not sentry:FindFirstChild("Head") then',
          '\tlocal root = sentry.HumanoidRootPart',
          '\tlocal function add(name)',
          '\t\tlocal part = Instance.new("Part")',
          '\t\tpart.Name = name',
          '\t\tpart.Size = Vector3.new(0.2, 0.2, 0.2)',
          '\t\tpart.Transparency = 1',
          '\t\tpart.CanCollide = false',
          '\t\tpart.CFrame = root.CFrame',
          '\t\tpart.Parent = sentry',
          '\t\treturn part',
          '\tend',
          '\tlocal function join(name, part0, part1)',
          '\t\tlocal weld = Instance.new("Weld")',
          '\t\tweld.Name = name',
          '\t\tweld.Part0 = part0',
          '\t\tweld.Part1 = part1',
          '\t\tweld.Parent = part0',
          '\tend',
          '\tlocal torso, head = add("Torso"), add("Head")',
          '\tjoin("RootJoint", root, torso)',
          '\tjoin("Neck", torso, head)',
          'end',
          '',
          'local ReplicaServer = require(',
        )],
      ] },
    // 2017 puts a character on its spawn after CharacterAdded: an earlier move
    // is undone and the player stays on the baseplate.
    { name: 'players on the map',
      pairs: [
        ['local spawn = spawns[math.random(1, #spawns)]', lines(
          'if not character then return end',
          '\t\tfor _ = 1, 300 do',
          '\t\t\twait()',
          '\t\t\tif character:IsDescendantOf(workspace) then break end',
          '\t\tend',
          '\t\tlocal spawn = spawns[math.random(1, #spawns)]',
        )],
      ] },
    // A name for a token can be used once, so a player who came back to the same server got no cash and no units ...
    { name: 'coming back to the same server',
      pairs: [
        ['typeof(Replica.New())} = {}', 'typeof(Replica.New())} = {}\nlocal ReplicaTokens = {}'],
        ['\tReplicas[player] = Replica.New({', '\tReplicaTokens[player.UserId] = ReplicaTokens[player.UserId] or Replica.Token(player.UserId .. "_data")\n\tReplicas[player] = Replica.New({'],
        ['Token = Replica.Token(`{player.UserId}_data`),', 'Token = ReplicaTokens[player.UserId],'],
      ] },
    // ... and one player without cash stopped the waves for everybody.
    { name: 'reward for an enemy', pairs: [['local leaderstats = player.leaderstats\n\t\t\tif not leaderstats then', 'local leaderstats = player:FindFirstChild("leaderstats")\n\t\t\tif not leaderstats then']] },
    { name: 'reward for a wave',
      pairs: [
        ['player.leaderstats.Cash.Value += wave * 30', 'local leaderstats = player:FindFirstChild("leaderstats")\n\t\t\tif leaderstats then leaderstats.Cash.Value += wave * 30 end'],
      ] },
    // A match had no end: the waves went on without a base, after the last one nothing
    // came, and whoever joined later found a dead server. Now the units and enemies
    // go, everybody gets the starting cash and the next match begins on the same map.
    { name: 'the next match',
      pairs: [
        ['\tlocal gamemode = GameMain.HandleVotes()\n\tlocal waveData', lines(
          '\twhile true do',
          '\t\trepeat task.wait(1) until GameMain.SomebodyReady()',
          '\t\tGameMain.PlayMatch()',
          '\t\tGameMain.EndMatch()',
          '\tend',
          'end',
          '',
          '-- cash comes with the save, which can take 45 s after a crash',
          'function GameMain.SomebodyReady()',
          '\tfor _, player in Players:GetPlayers() do',
          '\t\tif player:FindFirstChild("leaderstats") then return true end',
          '\tend',
          '\treturn false',
          'end',
          '',
          'function GameMain.PlayMatch()',
          '\tlocal gamemode = GameMain.HandleVotes()',
          '\tlocal waveData',
        )],
        ['\t\tenemySpawner:SpawnWave(wave)\n\t\tenemySpawner.WaveCompleted:Wait()\n', lines(
          '\t\tlocal completed = false',
          '\t\tlocal connection = enemySpawner.WaveCompleted:Connect(function() completed = true end)',
          '\t\tenemySpawner:SpawnWave(wave)',
          '\t\trepeat task.wait(0.1) until completed or replica.Data.GameEnded',
          '\t\tconnection:Disconnect()',
          '\t\tif wave == #waveData then',
          '\t\t\t-- a wave also counts as done when its first enemies fall before the next ones are there',
          '\t\t\tlocal quiet = 0',
          '\t\t\trepeat',
          '\t\t\t\ttask.wait(1)',
          '\t\t\t\tquiet = #workspace.Enemies:GetChildren() == 0 and quiet + 1 or 0',
          '\t\t\tuntil quiet > 3 or replica.Data.GameEnded',
          '\t\tend',
          '\t\tif replica.Data.GameEnded then return end',
          '',
        )],
        ['function GameMain.DamageBase(', lines(
          'function GameMain.EndMatch()',
          '\tif not replica.Data.GameEnded then',
          '\t\treplica:Set({"EndType"}, "Win")',
          '\t\treplica:Set({"GameEnded"}, true)',
          '\tend',
          '\treplica:Set({"TimerContext"}, " until next match")',
          '\tfor i = 15, 0, -1 do',
          '\t\treplica:Set({"Timer"}, i)',
          '\t\ttask.wait(1)',
          '\tend',
          '\t-- without health a figure ends its own AI and is taken away',
          '\tlocal started = os.clock()',
          '\trepeat',
          '\t\tfor _, folder in {workspace.Enemies, workspace.Units} do',
          '\t\t\tfor _, model in folder:GetChildren() do',
          '\t\t\t\tlocal humanoid = model:FindFirstChildOfClass("Humanoid")',
          '\t\t\t\tif humanoid and os.clock() - started < 5 then humanoid.Health = 0 else model:Destroy() end',
          '\t\t\tend',
          '\t\tend',
          '\t\ttask.wait(0.5)',
          '\tuntil #workspace.Enemies:GetChildren() + #workspace.Units:GetChildren() == 0',
          '\tfor _, player in Players:GetPlayers() do',
          '\t\tlocal leaderstats = player:FindFirstChild("leaderstats")',
          '\t\tif leaderstats then leaderstats.Cash.Value = 1000 end',
          '\tend',
          '\treplica:Set({"Enemies"}, 0)',
          '\treplica:Set({"Wave"}, 0)',
          '\treplica:Set({"BaseHealth"}, replica.Data.BaseMaxHealth)',
          '\treplica:Set({"GameEnded"}, false)',
          'end',
          '',
          'function GameMain.DamageBase(',
        )],
      ] },
    // It showed the maker's sample texts: five minutes, wave 12, 150 coins.
    { name: 'box at the end',
      pairs: [
        ['\t\t\tBG.GameEnd.Visible = new_value\n', lines(
          '\t\t\tlocal won = gameReplica.Data.EndType == "Win"',
          '\t\t\tBG.GameEnd.Message.Text = won and "Base Defended!" or "Base Destroyed!"',
          '\t\t\tBG.GameEnd.Wave.Text = (won and "You made it through wave " or "Died at wave ") .. gameReplica.Data.Wave',
          '\t\t\tBG.GameEnd.Time.Text = "The next match starts soon"',
          '\t\t\tBG.GameEnd.Coins.Visible = false',
          '\t\t\tBG.GameEnd.XP.Visible = false',
          '\t\t\tBG.GameEnd.Visible = new_value',
          '',
        )],
      ] },
    // 2017 has no such setting: the loop went on in every frame and filled the player's log.
    { name: 'reset button', pairs: [['startGUI:SetCore("ResetButtonCallback", false)', 'pcall(function() startGUI:SetCore("ResetButtonCallback", false) end)']] },
    // The balls and rockets kept there are marked CanQuery = false, which 2017 does not know: a new unit crept towards the camera.
    { name: 'placing past flying things',
      pairs: [['{self.model, workspace.Units, player.Character}', '{self.model, workspace.Units, player.Character, workspace.Debris}']] },
    // 2017 does not remember names: the server was asked for the owner in every frame. And
    // pointing at a part within a part left a loop without an end behind, also in every frame.
    { name: 'box of the unit under the mouse',
      pairs: [
        ['local lastHoverRig = nil', 'local lastHoverRig = nil\nlocal ownerNames = {}'],
        ['\t\trig = descendant.Parent\n', '\t\trig = rig.Parent\n'],
        ['hoverUI.TowerStats.Owner.Text = Players:GetNameFromUserIdAsync(rig:GetAttribute("Owner"))', lines(
          'local owner = rig:GetAttribute("Owner")',
          '\tif owner and not ownerNames[owner] then',
          '\t\townerNames[owner] = ""',
          '\t\tpcall(function() ownerNames[owner] = Players:GetNameFromUserIdAsync(owner) end)',
          '\tend',
          '\thoverUI.TowerStats.Owner.Text = owner and ownerNames[owner] or ""',
        )],
      ] },
    { name: 'FastCast table functions', pairs: [['local RobloxTable = table\nlocal Table = {}', ['local RobloxTable = table', 'local Table = {}', ...TABLE_FUNCTIONS].join('\n')]] },
    { name: 'PartCache table functions',
      all: true,
      pairs: [
        ['\tTable[index] = value\nend', ['\tTable[index] = value', 'end', ...TABLE_FUNCTIONS].join('\n')],
        ['table.find(', 'Table.find('],
        ['table.move(', 'Table.move('],
        ['table.create(', 'Table.create('],
      ] },
    // Written this way the converter knows it for an AlignOrientation and uses its stand-in for CFrame.
    { name: 'Sentry turns to its target', pairs: [['\talignOrientation.CFrame = ', '\trootPart.AlignOrientation.CFrame = ']] },
    // This constraint looks at a point (AlignType 4), which 2017 cannot: everybody
    // faced the same way and walked backwards. The Sentry brings one of its own to aim.
    { name: 'facing the target',
      pairs: [
        ['self.alignOrientation = script.AlignOrientation:Clone()', lines(
          'local own = self.rootPart:FindFirstChild("AlignOrientation")',
          '\tself.alignOrientation = script.AlignOrientation:Clone()',
          '\tself.alignOrientation.Enabled = own == nil',
        )],
        ['self.alignOrientation.CFrame = CFrame.new(Vector3.new(self._position.X, self.rootPart.Position.Y, self._position.Z))', lines(
          'local from = self.rootPart.Position',
          '\tlocal to = Vector3.new(self._position.X, from.Y, self._position.Z)',
          '\tif (to - from).Magnitude > 0.1 then',
          '\t\tself.alignOrientation.CFrame = CFrame.new(from, to) * CFrame.Angles(0, math.rad(90), 0)',
          '\tend',
        )],
      ] },
    // No UIStroke in 2017: the line failed before the one that takes the text away.
    { name: 'damage numbers go away',
      pairs: [
        ['local tween0 = TweenService:Create(holder.Holder.BillboardGui.Label:FindFirstChildOfClass("UIStroke"), info1, {Transparency = 1})',
          'local stroke = holder.Holder.BillboardGui.Label:FindFirstChildOfClass("UIStroke")\n\tlocal tween0 = stroke and TweenService:Create(stroke, info1, {Transparency = 1}) or {Play = function() end}'],
      ] },
    // A joint cannot be switched off in 2017. The error came before the end of the
    // figure's AI, which went on for the dead, and before what some do at death.
    { name: 'ragdolls',
      pairs: [
        ['Socket.TwistLimitsEnabled = true', 'pcall(function() Socket.TwistLimitsEnabled = true end)'],
        ['Joint.Enabled = false', 'Joint:Destroy()'],
      ] },
    // Only the admin commands asked for a rank: anybody could let the server fetch any address (fetch) or jump about (blink, thru).
    { name: 'commands for everybody',
      pairs: [
        ['if context.Group == "DefaultAdmin" and', 'if (context.Group == "DefaultAdmin" or context.Group == "DefaultDebug") and'],
      ] },
  ],
};
