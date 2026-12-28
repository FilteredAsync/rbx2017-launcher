'use strict';

// Crossroads. The scripts of its slingshot, rocket launcher, trowel and time
// bomb are links to assets, which the server has as files of its own.

// A speed the server sets on a player is overwritten by the player's own game.
// A short BodyVelocity gets through; one at a time, several body parts touch.
const PUSH = 'if not h.Parent.Torso:FindFirstChild("PadPush") then local push = Instance.new("BodyVelocity") push.Name = "PadPush" push.velocity = Vector3.new(0,200,0)'
  + ' push.maxForce = Vector3.new(1e6, 1e6, 1e6) push.P = 1e5 push.Parent = h.Parent.Torso game:GetService("Debris"):AddItem(push, .15) end';

const AIM_SERVER = `-- The tools aim at humanoid.TargetPoint, which only the player's own game knows with FilteringEnabled.
local remote = Instance.new("RemoteEvent")
remote.Name = "AimPoint"
remote.Parent = game:GetService("ReplicatedStorage")
remote.OnServerEvent:connect(function(player, point)
	if typeof(point) ~= "Vector3" or not (point.magnitude < 1e5) then return end
	local humanoid = player.Character and player.Character:FindFirstChildOfClass("Humanoid")
	if humanoid then humanoid.TargetPoint = point end
end)
`;
// In StarterGui: this old file has no StarterPlayer.
const AIM_CLIENT = `local remote = game:GetService("ReplicatedStorage"):WaitForChild("AimPoint")
local player = game.Players.LocalPlayer
local mouse = player:GetMouse()
local last
while wait() and script.Parent do
	local point = mouse.Hit.p
	if point ~= last and player.Character and player.Character:FindFirstChildOfClass("Tool") then
		last = point
		remote:FireServer(point)
	end
end
`;

module.exports = {
  game: 'Crossroads',
  marks: ['LinkedSlingshot', 'LinkedTimebomb', 'PL3Trampoline'],
  scripts: [
    { name: 'bounce pads', pairs: [
      ['h.Parent.Torso.Velocity=Vector3.new(0,200,0)', PUSH],
    ] },
    // The click arrives before the point it was aimed at.
    { name: 'superball flies at the pointer', pairs: [
      ['local targetPos = humanoid.TargetPoint', 'wait(.1) if Tool.Parent ~= character then Tool.Enabled = true return end local targetPos = humanoid.TargetPoint'],
    ] },
    // Messages are only drawn from Workspace and PlayerGui.
    { name: 'found Battle Armor', pairs: [
      ['message.Parent = player', 'message.Parent = player:FindFirstChild("PlayerGui")'],
    ] },
    // humanoid.Torso is the invisible root part here.
    { name: 'team colour on the body', pairs: [
      ['humanoid.Torso.Color = teamColor', 'humanoid.Parent.Torso.Color = teamColor'],
      ['humanoid.Torso.Reflectance = 0.2', 'humanoid.Parent.Torso.Reflectance = 0.2'],
    ] },
  ],
  place: [
    { name: 'aim point, server', kind: 'add', parent: 'ServerScriptService', scriptClass: 'Script', scriptName: 'AimPoint', source: AIM_SERVER },
    { name: 'aim point, player', kind: 'add', parent: 'StarterGui', scriptClass: 'LocalScript', scriptName: 'AimPoint', source: AIM_CLIENT },
  ],
};
