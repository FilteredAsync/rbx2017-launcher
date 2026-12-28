'use strict';

// Adopt and Raise a Cute Kid.

// Roblox no longer has these: whoever put one on stood there without clothes.
const GONE = {
  Shirts: [566743904, 899418418, 899418626, 543795946, 872793952, 629668725, 552515338, 918116164, 519851580, 916169858, 870172834, 476835969, 862999925, 758585564,
    871054222, 912066842, 608174537, 871768754, 109292107, 589435049, 917279185, 518709364, 473498011, 910510512, 868212784],
  Pants: [876868526, 632066196, 559150559, 842226364, 905099159, 873180952, 590762770, 495785833, 904136933, 563153970, 878570985, 583732678, 904135075, 813952116,
    577438134, 916172932, 485382434, 842205452, 577468032, 843523386, 419670449, 909897196, 493515441, 470386857, 912353691, 888119019, 640421023, 268954537,
    871760164, 903955191, 112675728, 917551504],
};

// The boards' own script inserts the model on the player's side, which 2017
// refuses. The server does it, one board per player. Without MakeJoints the
// wheels stay behind and the board deletes itself. The rider's own engine moves
// the board into his character, so it is added without the model around it (else
// he keeps a ghost of it) and never taken away while somebody stands on it.
const board = (id) => `local Tool = script.Parent
local busy = false
-- the motor is there while somebody rides; PlatformStand stays true here after the first ride
local function ridden(board)
	local platform = board:FindFirstChildOfClass("SkateboardPlatform")
	return platform ~= nil and platform:FindFirstChild("PlatformMotor6D") ~= nil
end
Tool.Activated:Connect(function()
	local player = game.Players:GetPlayerFromCharacter(Tool.Parent)
	local torso = player and Tool.Parent:FindFirstChild("Torso")
	if busy or not torso then return end
	local name = player.Name .. "'s board"
	local old = workspace:FindFirstChild(name)
	if old and ridden(old) then return end
	busy = true
	local ok, asset = pcall(function() return game:GetService("InsertService"):LoadAsset(${id}) end)
	-- somebody may have stepped onto it while the new one was loading
	old = workspace:FindFirstChild(name)
	if ok and asset and old and ridden(old) then
		asset:Destroy()
		busy = false
		return
	end
	if ok and asset then
		if old then old:Destroy() end
		local board = asset:FindFirstChildOfClass("Model") or asset
		board.Name = name
		board.Parent = workspace
		board:MakeJoints()
		board:MoveTo(torso.Position + torso.CFrame.lookVector * 8)
		Tool.Handle.Drop:Play()
		game:GetService("Debris"):AddItem(board, 14400)
	end
	wait(5)
	busy = false
end)
`;

// The doors for pass owners are in a model, not in Workspace itself.
const door = (name) => ({
  name: `open door: ${name}`, kind: 'script', at: `Workspace.Model.${name}.Script`, script: 'LocalScript',
  find: `game.Workspace:FindFirstChild("${name}"):Destroy()`,
  replace: `for _, model in pairs(workspace:GetChildren()) do\n\tlocal door = model.Name == "Model" and model:FindFirstChild("${name}")\n\tif door then door:Destroy() end\nend`,
});

module.exports = {
  game: 'Adopt and Raise a Cute Kid',
  marks: ['gamepasshandler', 'StrollerColor', 'PaymentInterval'],
  place: [
    // Far to the right in these lines, after hundreds of spaces, stood a check
    // that gave one account every pass and an admin panel. In the stroller
    // colours it also broke the pass for everybody else.
    { name: 'hidden account in the passes', kind: 'script', script: 'StrollerColor, gamepasshandler, admin', regex: true, find: '(PlayerOwnsAsset\\(\\w+,\\w+\\) ?then)[ \\t]+end if .*$', replace: '$1' },
    { name: 'hidden account in the money', kind: 'script', script: 'Leaderboard', regex: true, find: '^(coins\\.Value=1)[ \\t]+if p\\.UserId==.*$', replace: '$1' },
    // Loads its commands from another account's module, for owners by name.
    { name: 'admin tool from outside', kind: 'remove', at: 'Workspace', className: 'Model, Folder', objectName: 'HD Admin Commands' },
    { name: 'skateboard on the player\'s side', kind: 'remove', at: 'StarterPack.SkateTool', className: 'LocalScript', objectName: 'InsertBoard' },
    { name: 'skateboard', kind: 'add', at: 'StarterPack.SkateTool', scriptClass: 'Script', scriptName: 'DropBoard', source: board(27844321) },
    { name: 'snowboard on the player\'s side', kind: 'remove', at: 'ServerStorage.Snowboard', className: 'LocalScript', objectName: 'InsertBoard' },
    { name: 'snowboard', kind: 'add', at: 'ServerStorage.Snowboard', scriptClass: 'Script', scriptName: 'DropBoard', source: board(140984100) },
    // A server script on the screen does not run in 2017.
    { name: 'hat menu button', kind: 'class', at: 'StarterGui.HatGUI.Open', className: 'Script', objectName: 'Script', newClass: 'LocalScript' },
    door('TransportDoor'),
    door('Gamepass Vehicle Door'),
  ],
  scripts: [
    { name: 'clothes that are gone', pairs: [
      ['\n}\n\nreturn Items', `\n}\n\nfor kind, gone in pairs({\n${Object.entries(GONE).map(([kind, ids]) => `\t${kind} = {${ids.join(', ')}},`).join('\n')}\n}) do\n\tfor _, id in pairs(gone) do Items.Items[kind][id] = nil end\nend\n\nreturn Items`],
    ] },
    // The amount came from the client. Pay day is the server's own amount, at
    // most once per interval.
    { name: 'pay day', pairs: [
      ['game.ReplicatedStorage.money.OnServerEvent:Connect(function(plr, amount)\n\tplr.leaderstats.Cash.Value = plr.leaderstats.Cash.Value + amount', [
        'local settings = game.ReplicatedStorage.Settings',
        'local paid = {}',
        'game.ReplicatedStorage.money.OnServerEvent:Connect(function(plr)',
        '\tif paid[plr.UserId] and tick() - paid[plr.UserId] < settings.PaymentInterval.Value - 2 then return end',
        '\tpaid[plr.UserId] = tick()',
        '\tplr.leaderstats.Cash.Value = plr.leaderstats.Cash.Value + settings.PaymentAmount.Value',
      ].join('\n')],
    ] },
    { name: 'no money on request', pairs: [
      ['if ev=="Money"then\nlocal Money=p.leaderstats.Cash\nMoney.Value=Money.Value+ex1\n', 'if ev=="Money"then\n-- nothing in the game asks for this\n'],
    ] },
    { name: 'car prices', pairs: [
      ['game.ReplicatedStorage.Car.OnServerEvent:Connect(function(plr, car, price)\n', [
        'game.ReplicatedStorage.Car.OnServerEvent:Connect(function(plr, car)',
        '\tlocal model = workspace.Cars:FindFirstChild(tostring(car))',
        '\tif not model or not model:FindFirstChild("Button") then return end',
        '\tlocal price = model.Button.Price.Value',
        '',
      ].join('\n')],
    ] },
  ],
};
