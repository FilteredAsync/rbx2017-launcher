'use strict';

// Welcome to Bloxburg: a decompiled client with a very small server. The older
// fixes in lib/gamepatches.js (PATCHES) run first. The first mark is a line of
// the loop that "endless loops" stops: without that fix every client freezes
// as soon as a house or furniture appears, so a file without it gets nothing.

const lines = (...parts) => parts.join('\n');

module.exports = {
  game: 'Welcome to Bloxburg',
  marks: ['if found and object.PrimaryPart and found.PrimaryPart then', 'createNewHouse:Fire()', 'function module:HookFunction(dataType, func)'],
  place: [
    // A second top bar, over the first lines of the chat. Its menu and chat buttons do nothing here.
    { name: 'second top bar', kind: 'remove', at: 'StarterGui', className: 'ScreenGui', objectName: 'CoreGui' },
  ],
  scripts: [
    { name: 'endless loops at doors, beds and baths',
      all: true,
      pairs: [
        ['local found = object:findFirstChild("Door" .. doorNum)',
          'local found = object:findFirstChild("Door" .. doorNum) if not (found and object.PrimaryPart and found.PrimaryPart) then break end'],
        ['local thisAttach = object:findFirstChild("AttachPos" .. index)',
          'local thisAttach = object:findFirstChild("AttachPos" .. index) if not thisAttach then break end'],
      ] },
    // This second loading frame never hides: it stays on top, invisible, and takes every click.
    { name: 'Main Menu button', pairs: [['LoadingHandler:ShowLoading(5)', '-- (no loading frame here)']] },
    // After Main Menu this list is the only way back. It also holds its layout object, which has
    // no Button to wait for, and its entry has another name in this copy.
    { name: 'house list',
      pairs: [
        ['local button = offset:WaitForChild("Button")\n\t\tif offset.Name == "HouseButton"', 'if not offset:IsA("GuiObject") then\n\t\telseif offset.Name == "HouseFrameTemplate"'],
        ['scrollFrame.HouseButton:clone()', 'scrollFrame.HouseFrameTemplate:clone()'],
      ] },
    // The store offered passes that are off sale (offSale below) for "Buy (300 R$)", and the
    // ones a player has for "Buy ((Owned) R$)".
    { name: 'store says what is not for sale',
      pairs: [
        ['.Text = "Buy (" .. (data.Owned', '.Text = data.Owned and "Owned" or not data.IsForSale and "Not for sale" or "Buy (" .. (data.Owned'],
        ['data.Owned and 0.5 or 0', 'data.IsForSale and not data.Owned and 0 or 0.5'],
      ] },
    // A menu of the bottom bar never closed: it forgot at once that it was open.
    { name: 'bottom bar menus close', pairs: [['curType = type -- move this up here!\n\t\t\tmodule:MinimizeTab()\n', 'module:MinimizeTab()\n\t\t\tcurType = type ~= "Store" and type or nil\n']] },
    // A new player's start money was saved as Blockbux too: 8 500 of them on the second visit.
    { name: 'Blockbux are not money',
      pairs: [
        ['saveStat(player, "Blockbux", DEFAULT_MONEY)', 'saveStat(player, "Blockbux", 0)'],
        ['saveStat(player, "Blockbux", money.Value)', 'saveStat(player, "Blockbux", blockbux.Value)'],
      ] },
    // The server had no answer to LoadHouse. The house still stands on the plot: the list only has houses of this visit.
    { name: 'back to the house',
      pairs: [
        ['DataManager:HookEvent("SaveHouseData", function(player, data)', lines(
          'DataManager:HookFunction("LoadHouse", function(plr, data)',
          '\tlocal stats = workspace.Stats:FindFirstChild(plr.Name)',
          '\treturn stats ~= nil and workspace.Plots:FindFirstChild("Plot_" .. plr.Name) ~= nil and typeof(data.House) == "Instance" and data.House.Parent == stats.Houses',
          'end)',
          '',
          'DataManager:HookEvent("SaveHouseData", function(player, data)',
        )],
      ] },
    // The house menu's buttons were connected once for each of the three main
    // buttons: "Not enough money" had to be closed nine times.
    { name: 'house menu answers once',
      pairs: [
        ['for _, obj in pairs(createHouseFrame:GetChildren()) do\n\t\t\t\tif obj:IsA("ImageButton") then', 'for _, obj in pairs(createHouseFrame:GetChildren()) do\n\t\t\t\tif button.Name == "Play" and obj:IsA("ImageButton") then'],
        ['createNewHouse.Event:Connect(function()\n', 'createNewHouse.Event:Connect(function()\n\t\t\t\tif button.Name ~= "Play" then return end\n'],
      ] },
    // Each use of Main Menu connected Play, Store and Options once more: the store opened twice, three times...
    { name: 'main menu answers once', pairs: [['for _, button in pairs(mainFrame:GetChildren()) do', 'if #mainButtons > 0 then return end\n\tfor _, button in pairs(mainFrame:GetChildren()) do']] },
    // The volumes stood at 0 and changed nothing: other names for the start value and for the two kinds of
    // sound. This module runs twice, and each copy had values of its own: they share them now.
    { name: 'options work',
      pairs: [
        ['data.Default or data.Range[1]', 'data.Value'],
        ['data.Default or false', 'data.Value'],
        ['valueObj.Name = name\n', 'valueObj.Name = name\n\tlocal shared = optionsFrame:FindFirstChild(name)\n\tif shared then valueObj = shared else valueObj.Parent = optionsFrame end\n'],
        ['soundHandler:SetVolume(tostring(option.Name), option.Value / 5)', 'soundHandler:SetVolume((option.Name:gsub("Volume", "")), option.Value / 5)'],
      ] },
    // A fade stopped the one before it, which left dark layers over the screen.
    { name: 'fades', pairs: [['lastTween:Disconnect()', '-- (each fade runs to its end)']] },
    { name: 'build list opens again', pairs: [['if list.Visible or curPath == path then\n\t\tchangeList(false)\n', 'if list.Visible or curPath == path then\n\t\tchangeList(false)\n\t\tif curPath == path then curPath = nil return end\n']] },
    // Each use of a tool left its click and its loop running: Paint and plain clicks sold things.
    { name: 'tools let go',
      pairs: [
        ['mouse.Button1Down:Connect(function()\n\t\t\tif not oldTarget then return end', 'local toolClick = mouse.Button1Down:Connect(function()\n\t\t\tif not oldTarget or curTool ~= tool then return end'],
        ['task.wait()\n\n\t\t\tlocal mouseTarget = module:CastMouseRay()', 'task.wait()\n\t\t\tif curTool ~= tool then toolClick:Disconnect() return end\n\t\t\tlocal mouseTarget = module:CastMouseRay()'],
      ] },
    // The preview never followed the mouse. Floor only: no snapping to walls or counters, no collision check.
    { name: 'furniture preview',
      pairs: [
        ['CFrame.new(mouse.Hit.Position)', 'CFrame.new(mouse.Hit.p)'],
        ['gridPos - gridPos.Position', 'gridPos - gridPos.p'],
        ['\t\t\t\t\telse\n\t\t\t\t\t\tupdatePlacement()\n', lines(
          '\t\t\t\t\telse',
          '\t\t\t\t\t\tupdatePlacement()',
          '\t\t\t\t\t\tlocal aim = canMove and module:GetMousePos()',
          '\t\t\t\t\t\tif aim then curPos = module:ConvertPos(aim.p, gridInc * (customGridInc and 1 or buildSettings:GetPlacementGrid()[2]), 0).p end',
          '\t\t\t\t\t\tif curPos and obj.PrimaryPart then',
          '\t\t\t\t\t\t\trotateNum = rotateMouse',
          '\t\t\t\t\t\t\tlocal up = obj.PrimaryPart.Position.Y - (obj:GetModelCFrame().Y - obj:GetModelSize().Y / 2)',
          '\t\t\t\t\t\t\tcenterPos = CFrame.new(curPos.X, plot.Ground.Position.Y + plot.Ground.Size.Y / 2 + up, curPos.Z)',
          '\t\t\t\t\t\t\tobj:SetPrimaryPartCFrame(centerPos * CFrame.Angles(0, rotateNum, 0))',
          '\t\t\t\t\t\t\tcanPlace = true if not isMoving and (item.BSPrice or (item.Price or 0) > clientStats:Get("Money")) then canPlace = "Not enough money" end',
          '\t\t\t\t\t\t\tmouseDesc.Position = UDim2.new(0, mouse.X, 0, mouse.Y)',
          '\t\t\t\t\t\tend',
          '',
        )],
        // When placing ends, its clicks and its preview end too: each later click bought another piece.
        ['\t\t\t\t\t\tif connection then\n\t\t\t\t\t\t\tconnection:Disconnect()\n\t\t\t\t\t\tend\n', lines(
          '\t\t\t\t\t\tif connection then',
          '\t\t\t\t\t\t\tconnection:Disconnect() mouseUp:disconnect() mouseDown:disconnect() mouseRDown:disconnect() inputBegan:disconnect()',
          '\t\t\t\t\t\t\tif piece and piece.Parent == tempFolder then piece.Parent = home end',
          '\t\t\t\t\t\t\tobj:Destroy()',
          '\t\t\t\t\t\tend',
          '',
        )],
        // Any key and any click turned the piece, so it never stood as the preview showed it.
        ['if (input.KeyCode.Name == "R" or canRotate) and rotateInc', 'if input.KeyCode.Name == "R" and canRotate and rotateInc'],
      ] },
    // A click on a piece in build mode picks it up. The piece itself waits out of sight until it is placed or the player cancels.
    { name: 'moving furniture',
      pairs: [
        ['local object, objectType = module:GetTarget(mouseTarget and mouseTarget.Parent or nil)', 'local object, objectType = module:GetTarget(mouseTarget and mouseTarget.Instance and mouseTarget.Instance.Parent or nil)'],
        ['wallHandler:FillHole(object.Parent.Parent, object.PrimaryPart)\n        end\n        module:StartPlacing', 'return\n        end\n        module:StartPlacing'],
        ['if not isMoving or not "Moving \\\'" then', 'if true then'],
        ['local originalParent = originalPosition and obj.Parent or nil\n\t\t\tif not plot then', lines(
          'local originalParent = nil',
          '\t\t\tlocal piece = originalPosition and isMoving or nil',
          '\t\t\tlocal home = piece and piece.Parent',
          '\t\t\toriginalPosition = nil',
          '\t\t\tif piece then piece.Parent = tempFolder end',
          '\t\t\tif not plot then',
        )],
        ['        rotateMouse = plotRotation\n      end\n', lines(
          '        rotateMouse = plotRotation',
          '        if piece and piece.PrimaryPart then local look = piece.PrimaryPart.CFrame.lookVector rotateMouse = -math.atan2(look.z, look.x) - math.pi * 0.5 end',
          '      end',
          '',
        )],
      ] },
    // Every item said "$ 0" in the list and "$ 100" while placing.
    { name: 'prices',
      pairs: [
        ['btn.ImageLabel.Image = "rbxassetid://" .. (info.Icon or "")\n', lines(
          'btn.ImageLabel.Image = "rbxassetid://" .. (info.Icon or "")',
          '\t\tbtn.PriceLabel.Text = info.BSPrice and "B$ " .. textHandler:SeparateNumber(info.BSPrice) or "$ " .. textHandler:SeparateNumber(info.Price or 0)',
          '\t\tif info.BSPrice then btn.PriceLabel.TextColor3 = Color3.new(2 / 3, 0, 1) end',
          '',
        )],
        ['    mouseDesc.Money.Visible = true\n', lines(
          '    mouseDesc.Money.Visible = not isMoving',
          '    mouseDesc.Money.Text = item.BSPrice and "B$ " .. textHandler:SeparateNumber(item.BSPrice) or "$ " .. textHandler:SeparateNumber(item.Price or 0)',
          '    mouseDesc.Money.TextLabel.Text = mouseDesc.Money.Text',
          '',
        )],
        ['mouseDesc.Label1.Text = "Move - Select"\n', 'mouseDesc.Label1.Text = "Move - Select"\n\t\tmouseDesc.Money.Visible = false\n'],
      ] },
    // The server had no answer to PlaceObject. Moving a piece costs nothing and takes the old one away.
    // Blockbux items, doors and windows are refused: this copy has nothing for them.
    { name: 'furniture on the server',
      pairs: [
        ['DataManager:HookFunction("SellObject", function(plr, data)', lines(
          'local placeItems = require(ReplicatedStorage.Modules.Items)',
          'DataManager:HookFunction("PlaceObject", function(plr, data)',
          '\tlocal plot = workspace.Plots:FindFirstChild("Plot_" .. plr.Name)',
          '\tlocal objects = plot and plot.House:FindFirstChild("Objects")',
          '\tlocal item, old = placeItems:GetItem(data.Name), data.Moved',
          '\tlocal money = workspace.Stats[plr.Name].Money',
          '\tif not objects or not item or not item.Object or not item.Price or item.Type == "Doors" or item.Type == "Windows" or typeof(data.Pos) ~= "Vector3" then return false end',
          '\tif old and (typeof(old) ~= "Instance" or old.Name ~= item.Name or not old:IsDescendantOf(plot.House)) then return false end',
          '\tlocal rel, size = plot.Ground.CFrame:pointToObjectSpace(data.Pos), plot.Ground.Size',
          '\tif not (math.abs(rel.X) <= size.X / 2 and math.abs(rel.Z) <= size.Z / 2) or (not old and money.Value < item.Price) then return false end',
          '\tlocal obj = item.Object:Clone()',
          '\tobj:SetPrimaryPartCFrame(CFrame.new(data.Pos) * CFrame.Angles(0, tonumber(data.Rot) or 0, 0))',
          '\tobj.Parent = objects',
          '\tif old then old:Destroy() return obj end',
          '\tmoney.Value = money.Value - item.Price',
          '\treturn obj, item.Price',
          'end)',
          '',
          'DataManager:HookFunction("SellObject", function(plr, data)',
        )],
      ] },
    // A click without dragging bought a wall that stands nowhere.
    { name: 'walls need a length', pairs: [['local length = direction.Magnitude\n', 'local length = direction.Magnitude\n\tif not (length >= 1) then return nil, nil, nil, "Too short" end\n']] },
    // Anybody could sell, and so remove, anything in the world.
    { name: 'sell only your own',
      pairs: [
        ['if object and object:IsDescendantOf(workspace) then', 'local ownPlot = workspace.Plots:FindFirstChild("Plot_" .. plr.Name)\n\tif object and ownPlot and object:IsDescendantOf(ownPlot.House) then'],
      ] },
    // The house and all that is in it are gone after leaving, but the money spent on them was saved as spent.
    // The saved money is what the player would have without the house: nothing is lost, and selling gains nothing.
    { name: 'house money comes back',
      pairs: [
        ['local function saveStat(player, statName, value)\n', 'local houseSpent = {}\nlocal function saveStat(player, statName, value)\n\tif statName == "Money" then value = value + (houseSpent[player] or 0) end\n'],
        ['\tmoney.Value = money.Value - item.Price\n', '\thouseSpent[plr] = (houseSpent[plr] or 0) + item.Price -- (before the change, which saves at once)\n\tmoney.Value = money.Value - item.Price\n'],
        ['\tmoney.Value -= cost\n', '\thouseSpent[player] = (houseSpent[player] or 0) + cost\n\tmoney.Value -= cost\n'],
        ['\tmoneyValue.Value += sellValue\n', '\thouseSpent[plr] = (houseSpent[plr] or 0) - sellValue\n\t\tmoneyValue.Value += sellValue\n'],
        ['\tplayerStats:Destroy()\n', '\tplayerStats:Destroy()\n\t\t\thouseSpent[player] = nil\n'],
      ] },
    // Money that could not be read became the start money, and that was saved over the real sum.
    { name: 'money that cannot be read is left alone',
      pairs: [
        ['\telse\n\t\tmoney.Value = DEFAULT_MONEY\n\tend', '\telse\n\t\tplayerStats:Destroy()\n\t\tplayer:Kick("Your money could not be loaded. Please join again.")\n\t\treturn\n\tend'],
      ] },
    // Who left in build mode left the invisible walls around his plot, and the next owner could not get out.
    { name: 'build barrier goes with its player',
      pairs: [
        ['if leavingPlayer == player then\n', 'if leavingPlayer == player then\n\t\t\tlocal barrier = workspace:FindFirstChild(player.Name .. "_BuildBarrier")\n\t\t\tif barrier then barrier:Destroy() end\n'],
        ['local barrier = barrierTemplate:Clone()\n', 'local old = Workspace:FindFirstChild(plr.Name .. "_BuildBarrier")\n\tif old then old:Destroy() end\n\tlocal barrier = barrierTemplate:Clone()\n'],
      ] },
    // The house was never built. It is always DefaultHouse, whichever was picked;
    // what the plot still has from an earlier house goes first.
    // Doors do not open in this copy, so its doors can be walked through.
    { name: 'the house is built',
      pairs: [
        ['local offset = houseOrigin - plotOrigin\n', 'houseModel:ClearAllChildren()\n'],
        ['clone.Parent = houseModel\n\t\tend\n', lines(
          'clone.Parent = houseModel',
          '\t\tend',
          '\t\tlocal move = plot.Ground.CFrame * CFrame.new(0, plot.Ground.Size.Y / 2, 0) * CFrame.new(plotOrigin):inverse()',
          '\t\tlocal built = defaultHouse:Clone()',
          '\t\tlocal function shift(o) for _, c in pairs(o:GetChildren()) do if c:IsA("BasePart") then c.Anchored = true c.CFrame = move * c.CFrame if o.Name:find("^Door%d") then c.CanCollide = false end end shift(c) end end',
          '\t\tshift(built)',
          '\t\tfor _, group in pairs(built:GetChildren()) do',
          '\t\t\tlocal into = houseModel:FindFirstChild(group.Name)',
          '\t\t\tif into then for _, c in pairs(group:GetChildren()) do c.Parent = into end else group.Parent = houseModel end',
          '\t\tend',
          '',
        )],
      ] },
    // The spawn is a closed box that only the menu leads out of: a respawn goes to the player's mailbox.
    { name: 'respawn at home',
      pairs: [
        ['local playerStats = Instance.new("BoolValue")', lines(
          'player.CharacterAdded:Connect(function(char)',
          '\t\tlocal plot, stats = workspace.Plots:FindFirstChild("Plot_" .. player.Name), workspace.Stats:FindFirstChild(player.Name)',
          '\t\tif not plot or not stats or #stats.Houses:GetChildren() < 1 then return end',
          '\t\tchar:WaitForChild("HumanoidRootPart") wait(0.5)',
          '\t\tchar:MoveTo(plot["Mail Box"]:GetModelCFrame().p + Vector3.new(4, 3, 0))',
          '\tend)',
          '\tlocal playerStats = Instance.new("BoolValue")',
        )],
      ] },
  ],
  // Unlocked Stereo and Excellent Employee: only their names are left in this copy.
  // Premium: its plot picker never opens, everybody has a plot from the start.
  // Multiple Floors: this copy cannot build floors, stairs or roofs.
  offSale: [431315255, 454206201, 458406392, 473189244],
};
