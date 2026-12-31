'use strict';

// Everything SpecialService and Radon's script modes add to 2017, in one
// place (with functions.js). From this come
//   - the module's list of classes, properties and defaults (specialservice.js),
//   - the names the scripts of a game are looked through for (rewrite.js),
//   - the reference on the website (tools/build-scripting-page.js) and in
//     Studio (tools/studio-plugin/Radon.lua).
// tools/specialservice-tests.js checks that all of it is in the code, and all
// of the code in here.
//
// members: one per line,
//   Name: type = default -- what it is        a property
//   event Name(arguments) -- when it fires
//   :Name(arguments) -> result -- what it does   a method
//   .Name(arguments) -> result -- what it does   a function of the thing itself
// nothing: properties real Roblox has too; scripts can set them, and nothing happens.
// examples: { title, where, code }. where: "part" (a Script in a part), "server"
// (a Script in ServerScriptService), "client" (a LocalScript in
// StarterPlayerScripts), "gui" (a LocalScript in a ScreenGui).
// What is not an instance is in functions.js.

// Enums 2017 does not have. Their items are strings here.
const enums = { // in the order of their numbers
  ProximityPromptExclusivity: ['OnePerButton', 'OneGlobally', 'AlwaysShow'],
  ProximityPromptStyle: ['Default', 'Custom'],
  HighlightDepthMode: ['AlwaysOnTop', 'Occluded'],
  ApplyStrokeMode: ['Contextual', 'Border'],
  VelocityConstraintMode: ['Line', 'Plane', 'Vector'],
  ChatVersion: ['LegacyChatService', 'TextChatService'],
  SortDirection: ['Ascending', 'Descending'],
};

// Instance.new(name). simple: becomes this class of 2017. into: where Studio's
// window puts one, pick: what it says when something else is selected.
const classes = [
  {
    name: 'ProximityPrompt', group: 'In the world', base: 'Instance',
    into: 'BasePart Attachment Model', pick: 'Select a part, an attachment or a model first.',
    about: 'Shows a key to press when a player is near. Put it in a part, an attachment or a model.',
    nothing: 'AutoLocalize RootLocalizationTable',
    members: `
ActionText: string = Interact -- What pressing the key does.
ObjectText: string = -- What it belongs to. A small line above ActionText.
KeyboardKeyCode: Enum.KeyCode = E -- The key.
GamepadKeyCode: Enum.KeyCode = ButtonX -- The button on a controller.
HoldDuration: number = 0 -- How many seconds the key has to be held.
MaxActivationDistance: number = 10 -- How near a player has to be, in studs.
RequiresLineOfSight: bool = true -- Hides it while something is between the camera and the part.
Enabled: bool = true -- Off: nobody sees it.
Exclusivity: Enum.ProximityPromptExclusivity = OnePerButton -- Which ones show when several are near: the nearest of each key, the nearest of all, or every one.
ClickablePrompt: bool = true -- Players can click or tap it too.
UIOffset: Vector2 = 0, 0 -- Moves it on the screen, in pixels.
Style: Enum.ProximityPromptStyle = Default -- Custom draws nothing, so you can draw your own when PromptShown fires.
event Triggered(player) -- A player used it.
event TriggerEnded(player) -- They let go of the key after that.
event PromptButtonHoldBegan(player) -- They started to hold the key.
event PromptButtonHoldEnded(player) -- They stopped holding it.
event PromptShown(inputType) -- It appeared. Only in LocalScripts.
event PromptHidden() -- It went away. Only in LocalScripts.
:InputHoldBegin() -- Presses it for the player, for your own buttons. Only in LocalScripts.
:InputHoldEnd() -- Lets go again.`,
    examples: [{
      title: 'A door', where: 'part', code: `
local door = script.Parent
door.Anchored = true

local prompt = Instance.new("ProximityPrompt")
prompt.ActionText = "Open"
prompt.ObjectText = "Door"
prompt.Parent = door

prompt.Triggered:Connect(function(player)
	local open = prompt.ActionText == "Open"
	door.Transparency = open and 0.7 or 0
	door.CanCollide = not open
	prompt.ActionText = open and "Close" or "Open"
	print(player.Name .. " used the door")
end)`,
    }, {
      title: 'Hold a key for two seconds', where: 'part', code: `
local prompt = Instance.new("ProximityPrompt")
prompt.ActionText = "Search"
prompt.KeyboardKeyCode = Enum.KeyCode.F
prompt.HoldDuration = 2
prompt.Parent = script.Parent

prompt.PromptButtonHoldBegan:Connect(function(player)
	print(player.Name .. " is searching")
end)
prompt.Triggered:Connect(function(player)
	print(player.Name .. " found something")
end)`,
    }],
  },
  {
    name: 'Highlight', group: 'In the world', base: 'Instance',
    into: 'BasePart Model', pick: 'Select a part or a model first.',
    about: 'Colors and outlines a part or a model, up to 200 parts of it. Put it in what it should light up, or set Adornee.',
    members: `
Adornee: Instance = nil -- What it lights up. Empty: what it is in.
FillColor: Color3 = 1, 0, 0 -- The color on it.
FillTransparency: number = 0.5 -- 1 leaves only the outline.
OutlineColor: Color3 = 1, 1, 1 -- The color around it.
OutlineTransparency: number = 0 -- 1 leaves only the fill.
DepthMode: Enum.HighlightDepthMode = AlwaysOnTop -- AlwaysOnTop shows through walls, Occluded doesn't.
Enabled: bool = true -- Off: nothing is drawn.`,
    notes: ['The outline goes around every part, not around the whole model. Meshes and unions are outlined as boxes.'],
    examples: [{
      title: 'Light up a part while the mouse is on it', where: 'part', code: `
local part = script.Parent
part.Anchored = true

local highlight = Instance.new("Highlight")
highlight.FillColor = Color3.fromRGB(0, 162, 255)
highlight.Enabled = false
highlight.Parent = part

local click = Instance.new("ClickDetector", part)
click.MouseHoverEnter:Connect(function()
	highlight.Enabled = true
end)
click.MouseHoverLeave:Connect(function()
	highlight.Enabled = false
end)`,
    }],
  },
  {
    name: 'Beam', group: 'In the world', base: 'Instance',
    into: 'BasePart Attachment', pick: 'Select two parts or attachments first.',
    about: 'A curved band of color between two attachments. It leaves each one along its red arrow.',
    nothing: 'Brightness LightInfluence TextureSpeed ZOffset',
    members: `
Attachment0: Instance = nil -- Where it starts.
Attachment1: Instance = nil -- Where it ends.
Color: ColorSequence = 1, 1, 1 -- From start to end.
Transparency: NumberSequence = 0.5 -- From start to end.
Width0: number = 1 -- At the start, in studs.
Width1: number = 1 -- At the end.
CurveSize0: number = 0 -- How far it bends at the start.
CurveSize1: number = 0 -- How far it bends at the end.
Segments: number = 10 -- Straight pieces it is made of, up to 30.
FaceCamera: bool = false -- Always turns its wide side to the player.
Texture: string =  -- A picture along the beam, its top at Attachment0. It stands still.
TextureMode: Enum.TextureMode = Stretch -- Stretch: the picture TextureLength times. Wrap and Static: one every TextureLength studs.
TextureLength: number = 1 -- See TextureMode.
LightEmission: number = 0 -- At 1 the picture is left out, and the beam is see-through instead.
Enabled: bool = true -- Off: nothing is drawn.`,
    examples: [{
      title: 'A rainbow between two parts', where: 'part', code: `
local part = script.Parent
part.Anchored = true

local a = Instance.new("Attachment", part)
local b = Instance.new("Attachment", part)
b.Position = Vector3.new(16, 0, 0)

local beam = Instance.new("Beam")
beam.Attachment0 = a
beam.Attachment1 = b
beam.Width0 = 2
beam.Width1 = 2
beam.Segments = 20
beam.Color = ColorSequence.new(Color3.new(1, 0, 0), Color3.new(0, 0, 1))
beam.Transparency = NumberSequence.new(0)
beam.FaceCamera = true
beam.Parent = part`,
    }],
  },
  {
    name: 'Atmosphere', group: 'In the world', base: 'Instance',
    into: 'Lighting', pick: 'Select Lighting first.',
    about: 'Haze in the distance, drawn with 2017\'s fog. Put it in Lighting.',
    nothing: 'Decay Glare Offset',
    members: `
Density: number = 0.395 -- 0 is clear, 1 is thick.
Haze: number = 0 -- Brings the fog nearer, from 0 to 10.
Color: Color3 = 0.78, 0.78, 0.78 -- The color of the fog.`,
    examples: [{
      title: 'A foggy morning', where: 'server', code: `
local fog = Instance.new("Atmosphere")
fog.Density = 0.7
fog.Color = Color3.fromRGB(200, 210, 220)
fog.Parent = game:GetService("Lighting")`,
    }],
  },
  {
    name: 'LinearVelocity', group: 'Physics', base: 'Constraint',
    into: 'BasePart Attachment', pick: 'Select a part or an attachment first.',
    about: 'Moves a part at one speed. Put it in the part and set Attachment0.',
    nothing: 'Attachment1 Color ForceLimitMode MaxAxesForce MaxPlanarAxesForce ReactionForceEnabled Visible',
    members: `
Attachment0: Instance = nil -- An attachment in the part it moves.
VectorVelocity: Vector3 = 0, 0, 0 -- Which way and how fast, in studs a second.
VelocityConstraintMode: Enum.VelocityConstraintMode = Vector -- Line: it only moves the part along LineDirection, and the part can still fall or be pushed. Plane: along two directions.
LineDirection: Vector3 = 1, 0, 0 -- For Line: which way.
LineVelocity: number = 0 -- For Line: how fast.
PrimaryTangentAxis: Vector3 = 1, 0, 0 -- For Plane: the first direction.
SecondaryTangentAxis: Vector3 = 0, 0, 1 -- For Plane: the second direction.
PlaneVelocity: Vector2 = 0, 0 -- For Plane: how fast along each.
MaxForce: number = inf -- How strong it is.
ForceLimitsEnabled: bool = true -- Off: MaxForce doesn't count.
RelativeTo: Enum.ActuatorRelativeTo = World -- Attachment0: the direction turns with the part.
Enabled: bool = true -- Off: the part is let go.`,
    examples: [{
      title: 'A platform that goes up and down', where: 'part', code: `
local part = script.Parent
part.Anchored = false

local mover = Instance.new("LinearVelocity")
mover.Attachment0 = Instance.new("Attachment", part)
mover.Parent = part

while true do
	mover.VectorVelocity = Vector3.new(0, 4, 0)
	wait(3)
	mover.VectorVelocity = Vector3.new(0, -4, 0)
	wait(3)
end`,
    }],
  },
  {
    name: 'AngularVelocity', group: 'Physics', base: 'Constraint',
    into: 'BasePart Attachment', pick: 'Select a part or an attachment first.',
    about: 'Turns a part at one speed. Put it in the part and set Attachment0.',
    nothing: 'Attachment1 Color ReactionTorqueEnabled Visible',
    members: `
Attachment0: Instance = nil -- An attachment in the part it turns.
AngularVelocity: Vector3 = 0, 0, 0 -- Around which way and how fast, in radians a second.
MaxTorque: number = inf -- How strong it is.
RelativeTo: Enum.ActuatorRelativeTo = World -- Attachment0: the direction turns with the part.
Enabled: bool = true -- Off: the part is let go.`,
    examples: [{
      title: 'A spinning part', where: 'part', code: `
local part = script.Parent
part.Anchored = false

local spinner = Instance.new("AngularVelocity")
spinner.Attachment0 = Instance.new("Attachment", part)
spinner.AngularVelocity = Vector3.new(0, 3, 0)
spinner.Parent = part`,
    }],
  },
  {
    name: 'RigidConstraint', group: 'Physics', base: 'Constraint',
    into: 'BasePart Attachment', pick: 'Select two parts or attachments first.',
    about: 'Holds two attachments together, so their parts move as one.',
    nothing: 'Color DestructionEnabled DestructionForce DestructionTorque Visible',
    members: `
Attachment0: Instance = nil -- An attachment in the first part.
Attachment1: Instance = nil -- An attachment in the second part. It moves to the first.
Enabled: bool = true -- Off: the parts come apart.`,
    examples: [{
      title: 'A sign on a pole', where: 'part', code: `
local pole = script.Parent
local sign = Instance.new("Part", workspace)
sign.Size = Vector3.new(4, 2, 0.4)

local top = Instance.new("Attachment", pole)
top.Position = Vector3.new(0, pole.Size.Y / 2 + 1, 0)

local hold = Instance.new("RigidConstraint")
hold.Attachment0 = top
hold.Attachment1 = Instance.new("Attachment", sign)
hold.Parent = pole`,
    }],
  },
  {
    name: 'UICorner', group: 'Interface', base: 'UIComponent UIBase',
    into: 'GuiObject', pick: 'Select a Frame, a button or another GUI object first.',
    about: 'Rounds the corners of the Frame, button or label it is in.',
    members: `
CornerRadius: UDim = 0, 8 -- How round: a share of the shorter side, and pixels. UDim.new(1, 0) makes a circle.`,
    notes: ['Pictures keep square corners.'],
    examples: [{
      title: 'A round button', where: 'gui', code: `
local button = Instance.new("TextButton")
button.Text = "Play"
button.TextSize = 24
button.TextColor3 = Color3.new(1, 1, 1)
button.BackgroundColor3 = Color3.fromRGB(2, 183, 87)
button.Position = UDim2.new(0.5, -80, 0, 20)
button.Size = UDim2.new(0, 160, 0, 50)
button.Parent = script.Parent

local corner = Instance.new("UICorner")
corner.CornerRadius = UDim.new(0, 12)
corner.Parent = button`,
    }],
  },
  {
    name: 'UIStroke', group: 'Interface', base: 'UIComponent UIBase',
    into: 'GuiObject', pick: 'Select a Frame, a button or another GUI object first.',
    about: 'An outline around a Frame or picture, or around the letters of a label or button.',
    nothing: 'BorderOffset BorderStrokePosition LineJoinMode StrokeSizingMode ZIndex',
    members: `
Color: Color3 = 0, 0, 0 -- The color of the line.
Thickness: number = 1 -- In pixels. Around letters it is always 1.
Transparency: number = 0 -- 1 hides it.
ApplyStrokeMode: Enum.ApplyStrokeMode = Contextual -- Border: around the box, also on text.
Enabled: bool = true -- Off: no line.`,
    examples: [{
      title: 'A framed panel', where: 'gui', code: `
local panel = Instance.new("Frame")
panel.BackgroundColor3 = Color3.fromRGB(40, 40, 40)
panel.Position = UDim2.new(0.5, -100, 0, 90)
panel.Size = UDim2.new(0, 200, 0, 80)
panel.Parent = script.Parent

local corner = Instance.new("UICorner", panel)

local line = Instance.new("UIStroke")
line.Color = Color3.fromRGB(0, 162, 255)
line.Thickness = 3
line.Parent = panel`,
    }],
  },
  {
    name: 'UIGradient', group: 'Interface', base: 'UIComponent UIBase',
    into: 'GuiObject', pick: 'Select a Frame, a button or another GUI object first.',
    about: 'Lets the background go from one color to another.',
    members: `
Color: ColorSequence = 1, 1, 1 -- Mixed with the object's own color, so give that white.
Transparency: NumberSequence = 0 -- From start to end.
Rotation: number = 0 -- 0 goes to the right, 90 down. Others are rounded to these four directions.
Offset: Vector2 = 0, 0 -- Moves the colors along: 1 is the whole width.
Enabled: bool = true -- Off: one color again.`,
    notes: ['It is drawn in 24 steps. Text and pictures keep their own colors.'],
    examples: [{
      title: 'A sunset', where: 'gui', code: `
local sky = Instance.new("Frame")
sky.BackgroundColor3 = Color3.new(1, 1, 1)
sky.BorderSizePixel = 0
sky.Position = UDim2.new(0.5, -100, 0, 190)
sky.Size = UDim2.new(0, 200, 0, 100)
sky.Parent = script.Parent

local gradient = Instance.new("UIGradient")
gradient.Rotation = 90
gradient.Color = ColorSequence.new(Color3.fromRGB(80, 40, 140), Color3.fromRGB(255, 150, 60))
gradient.Parent = sky`,
    }],
  },
  { name: 'WorldModel', group: 'Stand-ins', simple: 'Model', about: 'Becomes a Model.' },
  { name: 'Actor', group: 'Stand-ins', simple: 'Model', about: 'Becomes a Model. Its scripts run as always.' },
  { name: 'CanvasGroup', group: 'Stand-ins', simple: 'Frame', about: 'Becomes a Frame.' },
  { name: 'UnreliableRemoteEvent', group: 'Stand-ins', simple: 'RemoteEvent', about: 'Becomes a RemoteEvent.' },
];

const more = require('./functions');
// Classes that are only tables here: Instance.new makes them all the same.
for (const entry of more.objects) if (entry.table) classes.push(entry);

module.exports = Object.assign({ enums, classes }, more);
