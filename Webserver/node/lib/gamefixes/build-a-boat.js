'use strict';

// Build A Boat For Treasure: a small remake with a few scripts of its own.

const lines = (...parts) => parts.join('\n');
const bound = (team, name, value) => ({
  name: `building area of ${team}: ${name}`, kind: 'property', at: `Workspace.${team}.Bounds.Z`, className: 'NumberValue', objectName: name, property: 'Value', value,
});

module.exports = {
  game: 'Build A Boat For Treasure',
  marks: ['game.ReplicatedStorage.DeleteSelection:Clone()', 'plrTeam.Base.Material = Enum.Material.Grass'],
  place: [
    // The file's limits leave no room in any team, so no block could be placed.
    bound('WhiteTeam', 'Z1', '-149'),
    bound('WhiteTeam', 'Z2', '-365.5'),
    bound('RedTeam', 'Z1', '-15'),
    bound('BlueTeam', 'Z1', '-15'),
    bound('BlueTeam', 'Z2', '-149'),
    // It lies over Roblox's own list, which shows the same, and is empty after every respawn.
    { name: 'second player list', kind: 'remove', at: 'StarterGui', className: 'ScreenGui', objectName: 'PlayerList' },
  ],
  scripts: [
    // The block list stays closed until the tool is out (it covered the Launch
    // button); the sky under the mouse no longer ends the loop; blocks are
    // counted here, because the server does not see this counter.
    { name: 'build tool', pairs: [
      ['local objectRot = Vector3.new(0, 0, 0)', 'local objectRot = Vector3.new(0, 0, 0) spawn(function() player:WaitForChild("PlayerGui"):WaitForChild("Build"):WaitForChild("ScrollingFrame").Visible = equipped end)'
        // whoever died with the tool in hand kept its see-through block in the world
        + ' for _, o in pairs(workspace:GetChildren()) do if o:IsA("Model") and game.ReplicatedStorage:WaitForChild("Objects"):FindFirstChild(o.Name) then o:Destroy() end end'],
      ['\t\tobject:SetPrimaryPartCFrame(CFrame.new(position))\n\t\t\n\t\tobject.PrimaryPart.Rotation = objectRot',
        '\t\tif position and object then object:SetPrimaryPartCFrame(CFrame.new(position) * CFrame.Angles(0, math.rad(objectRot.Y), 0)) end'],
      ['script.Parent.RemoteEvent:FireServer(pos, objectRot, block)',
        'if pos then script.Parent.RemoteEvent:FireServer(pos, objectRot, block) local left = player.PlayerGui.Build.ScrollingFrame:FindFirstChild(block.Name).IntAmount left.Value = left.Value - 1 end'],
    ] },
    // Blocks keep their rotation. The server also checks what the player's
    // screen checks: a block of the list, in the own area, as many as there are
    // (this script is new after every respawn, like the counter).
    { name: 'placing blocks', pairs: [
      ['script.Parent.RemoteEvent.OnServerEvent:Connect(function(player, pos, rot, block)', lines(
        'local placed = {}',
        'script.Parent.RemoteEvent.OnServerEvent:Connect(function(player, pos, rot, block)',
        '\tlocal team = player.Team and workspace:FindFirstChild(player.Team.Name)',
        '\tif not team or typeof(pos) ~= "Vector3" or typeof(rot) ~= "Vector3" or typeof(block) ~= "Instance" or block.Parent ~= game.ReplicatedStorage.Objects then return end',
        '\tlocal x, z = team.Bounds.X, team.Bounds.Z',
        '\tif not (pos.X < x.X1.Value + 2 and pos.X > x.X2.Value - 2 and pos.Z < z.Z1.Value + 2 and pos.Z > z.Z2.Value - 2) then return end',
        '\tplaced[block.Name] = (placed[block.Name] or 0) + 1',
        '\tif placed[block.Name] > game.StarterGui.Build.ScrollingFrame[block.Name].IntAmount.Value then return end',
      )],
      ['block:SetPrimaryPartCFrame(CFrame.new(pos))', 'block:SetPrimaryPartCFrame(CFrame.new(pos) * CFrame.Angles(0, math.rad(rot.Y), 0))'],
      ['\t\tplayer.PlayerGui.Build.ScrollingFrame:FindFirstChild(block.Name).IntAmount.Value -= 1', '\t\t-- (counted in the tool\'s LocalScript)'],
    ] },
    // Only own blocks and those of players who left, and the whole model: an
    // empty one stopped the launch. Only blocks in the world: the ones to copy
    // from have no owner either.
    { name: 'deleting blocks', pairs: [
      ['if target.Parent:FindFirstChild("Player") then\n\t\t\ttarget:Destroy()', 'if typeof(target) == "Instance" and target:IsDescendantOf(workspace) and target.Parent:FindFirstChild("Player") and target.Parent.Player.Value ~= "" and (target.Parent.Player.Value == player.Name or not game.Players:FindFirstChild(target.Parent.Player.Value)) then\n\t\t\ttarget.Parent:Destroy()'],
    ] },
    { name: 'launching', pairs: [
      ['game.ReplicatedStorage.RemoteEvents.Launch.OnServerEvent:Connect(function(plr, team)', 'game.ReplicatedStorage.RemoteEvents.Launch.OnServerEvent:Connect(function(plr)\n\tlocal team = plr.Team and workspace:FindFirstChild(plr.Team.Name)\n\tif not team then return end'],
      ['\t\tv.PrimaryPart.Anchored = false', '\t\tif v.PrimaryPart then v.PrimaryPart.Anchored = false end'],
    ] },
    // The base turned back into grass only after a death, not after the chest,
    // and old boats stayed. Now with every spawn, as soon as no launched boat is on it.
    { name: 'base after a round', pairs: [
      ['\t\tchar.Humanoid.Died:Connect(function()\n\t\t\tlocal plrTeam = workspace:FindFirstChild(plr.Team.Name)', lines(
        '\t\tspawn(function()',
        '\t\t\tlocal function loose(b) return b:FindFirstChild("Player") and not (b.PrimaryPart and b.PrimaryPart.Anchored) end',
        // (blocks somebody else is sailing on stay)
        '\t\t\tlocal function used(b) for _, p in pairs(game.Players:GetPlayers()) do local root = p ~= plr and p.Character and p.Character:FindFirstChild("HumanoidRootPart") if root and b.PrimaryPart and (root.Position - b.PrimaryPart.Position).magnitude < 30 then return true end end end',
        '\t\t\tfor _, w in pairs(workspace:GetChildren()) do if w:FindFirstChild("Builds") then for _, b in pairs(w.Builds:GetChildren()) do if loose(b) and (b.Player.Value == plr.Name or not game.Players:FindFirstChild(b.Player.Value)) and not used(b) then b:Destroy() end end end end',
        '\t\t\tlocal plrTeam = workspace:FindFirstChild(plr.Team.Name)',
        '\t\t\tlocal function busy()',
        '\t\t\t\tlocal base = plrTeam.Base',
        '\t\t\t\tfor _, b in pairs(plrTeam.Builds:GetChildren()) do',
        // (a block built onto a moving boat holds it: that one does not leave any more)
        '\t\t\t\t\tif loose(b) and b.PrimaryPart and not b.PrimaryPart:IsGrounded() then',
        '\t\t\t\t\t\tlocal at = base.CFrame:pointToObjectSpace(b.PrimaryPart.Position)',
        '\t\t\t\t\t\tif math.abs(at.X) < base.Size.X / 2 and math.abs(at.Z) < base.Size.Z / 2 then return true end',
        '\t\t\t\t\tend',
        '\t\t\t\tend',
        '\t\t\tend',
        '\t\t\twhile busy() do wait(1) end',
      )],
    ] },
    // In a window under 1340 pixels the sum ran out of the picture.
    { name: 'money in the picture', pairs: [[
      'while wait() do\n\tscript.Parent.Text = "$"',
      'script.Parent.Position = UDim2.new(1, -110, script.Parent.Position.Y.Scale, 0)\nwhile wait() do\n\tscript.Parent.Text = "$"',
    ]] },
    { name: 'chest pays once', pairs: [
      ['\twait(0.01)\n\tif hit and hit.Parent and game.Players:GetPlayerFromCharacter(hit.Parent) then',
        '\tlocal p = hit and hit.Parent and game.Players:GetPlayerFromCharacter(hit.Parent) busy = busy or {} if not p or busy[p] then return end busy[p] = true spawn(function() wait(3) busy[p] = nil end)\n'
        + '\tif hit and hit.Parent and game.Players:GetPlayerFromCharacter(hit.Parent) then'],
    ] },
    // Any block that left the rock stopped the count for all others, and a boat at
    // rest gives no new touches: it stayed there. Now every second for what is at the rock.
    { name: 'rocks', pairs: [
      [lines(
        'local hitting = false',
        '',
        'script.Parent.Touched:Connect(function(hit)',
        '\thitting = true',
        '\twhile hitting do',
        '\t\tif hit.Parent:FindFirstChild("Player") then',
        '\t\t\tif hit.Parent:FindFirstChild("Health") then',
        '\t\t\t\thit.Parent.Health.Value -= 1',
        '\t\t\t\tif hit.Parent.Health.Value <= 0 then',
        '\t\t\t\t\thit.Parent:Destroy()',
        '\t\t\t\tend',
        '\t\t\tend',
        '\t\tend',
        '\t\twait(1)',
        '\tend',
        'end)',
        '',
        'script.Parent.TouchEnded:Connect(function()',
        '\thitting = false',
        'end)',
      ), lines(
        'local rock = script.Parent',
        'while wait(1) do',
        '\tlocal reach = rock.Size / 2 + Vector3.new(0.3, 0.3, 0.3)',
        '\tlocal hit = {}',
        '\tfor _, part in pairs(workspace:FindPartsInRegion3(Region3.new(rock.Position - reach, rock.Position + reach), rock, 100)) do',
        '\t\tlocal block = part.Parent',
        '\t\tif block and not hit[block] and block:FindFirstChild("Player") and block:FindFirstChild("Health") then',
        '\t\t\thit[block] = true',
        '\t\t\tblock.Health.Value = block.Health.Value - 1',
        '\t\t\tif block.Health.Value <= 0 then block:Destroy() end',
        '\t\tend',
        '\tend',
        'end',
      )],
    ] },
  ],
};
