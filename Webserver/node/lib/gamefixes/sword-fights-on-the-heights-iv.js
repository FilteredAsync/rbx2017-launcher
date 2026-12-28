'use strict';

// Sword Fights on the Heights IV. The copy was saved from a running server:
// the lift's markers and the Jet Boots were already gone.

// A speed the server sets on a player is overwritten by the player's own game.
// A short BodyVelocity gets through; one at a time, several body parts touch.
const PUSH = 'if not h.Parent.Torso:FindFirstChild("PadPush") then local push = Instance.new("BodyVelocity") push.Name = "PadPush" push.velocity = Vector3.new($1)'
  + ' push.maxForce = Vector3.new(1e6, 1e6, 1e6) push.P = 1e5 push.Parent = h.Parent.Torso game:GetService("Debris"):AddItem(push, .15) end';

const marker = (y) => `<Item class="Part"><Properties><bool name="Anchored">true</bool><bool name="CanCollide">false</bool><CoordinateFrame name="CFrame"><X>97</X><Y>${y}</Y><Z>83</Z>`
  + '<R00>1</R00><R01>0</R01><R02>0</R02><R10>0</R10><R11>1</R11><R12>0</R12><R20>0</R20><R21>0</R21><R22>1</R22></CoordinateFrame>'
  + '<string name="Name">Level</string><float name="Transparency">1</float><Vector3 name="size"><X>1</X><Y>1</Y><Z>1</Z></Vector3></Properties></Item>';

// Written new: hold the left mouse button to fly toward the pointer.
const JET = `local bin = script.Parent
local player = game.Players.LocalPlayer
local force
local function stop()
	if force then force:Destroy() force = nil end
end
bin.Selected:connect(function(mouse)
	mouse.Icon = "rbxasset://textures/GunCursor.png"
	mouse.Button1Down:connect(function()
		local torso = player.Character and player.Character:FindFirstChild("Torso")
		if not torso or force then return end
		force = Instance.new("BodyVelocity")
		force.maxForce = Vector3.new(4e4, 4e4, 4e4)
		force.Parent = torso
		while force do
			force.velocity = mouse.Hit.lookVector * 40 + Vector3.new(0, 20, 0)
			wait()
		end
	end)
	mouse.Button1Up:connect(stop)
end)
bin.Deselected:connect(stop)
`;

const LINKED_SWORDS = ['GhostwalkerStand.Ghostwalker', 'VenomshankStand.Venomshank', 'WindforceStand.Windforce', 'FirebrandStand.Firebrand',
  'IlluminaStand.Illumina', 'DarkheartStand.Darkheart', 'IceDaggerStand.Ice Dagger'];

module.exports = {
  game: 'Sword Fights on the Heights IV',
  marks: ['GhostwalkerStand', 'TouchstoneStand', 'DeathPlateTrigger'],
  scripts: [
    // Messages are only drawn from Workspace and PlayerGui.
    { name: 'found Battle Armor and Jet Boots', pairs: [
      ['message.Parent = player', 'message.Parent = player:FindFirstChild("PlayerGui")'],
    ] },
  ],
  place: [
    // These three threw everybody past the map or beside the next platforms. Now
    // they reach a roof that lies that way: the middle tower or the one with the
    // stairs. Low, because of the grid of beams at height 338.
    { name: 'bounce pad to the middle tower', kind: 'script', script: 'Script', regex: true, find: 'Vector3\\.new\\(650, ?300, ?650\\)', replace: 'Vector3.new(146, 88, 182)' },
    { name: 'bounce pad to the tower with the stairs', kind: 'script', script: 'Script', regex: true, find: 'Vector3\\.new\\(600, ?300, ?330\\)', replace: 'Vector3.new(154, 85, 38)' },
    { name: 'lower bounce pad to the middle tower', kind: 'script', script: 'Script', regex: true, find: 'Vector3\\.new\\(80, ?200, ?80\\)', replace: 'Vector3.new(155, 88, 155)' },
    { name: 'bounce pads', kind: 'script', script: 'Script', regex: true, find: 'h\\.Parent\\.Torso\\.Velocity=Vector3\\.new\\(([^)]*)\\)', replace: PUSH },
    // The script reads only the heights: where the lift stands and the roof with the MedKit.
    { name: 'floors of the lift', kind: 'add', at: 'Workspace.Model.Elevator', unless: '<string name="Name">Levels</string>',
      xml: `<Item class="Model"><Properties><string name="Name">Levels</string></Properties>${marker(245.53)}${marker(337.2)}</Item>` },
    { name: 'Jet Boots', kind: 'add', at: 'Lighting', unless: '<string name="Name">JetScript</string>',
      xml: '<Item class="HopperBin"><Properties><int name="BinType">0</int><string name="Name">JetBoots</string></Properties><Item class="LocalScript"><Properties>'
        + `<bool name="Disabled">false</bool><string name="Name">JetScript</string><ProtectedString name="Source"><![CDATA[${JET}]]></ProtectedString></Properties></Item></Item>` },
    // Linked to a folder on Roblox's own machines; this is the same script as an asset.
    ...LINKED_SWORDS.map((sword) => ({ name: `cursor of ${sword.split('.')[1]}`, kind: 'property', className: 'LocalScript', objectName: 'Local Gui', at: `Workspace.Regen.${sword}`,
      property: 'LinkedSource', value: 'rbxassetid://1014476' })),
  ],
};
