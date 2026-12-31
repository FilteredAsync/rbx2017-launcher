-- == Characters ==

-- 2017's own six-part body.
local BODY = {
	{"Torso", Vector3.new(2, 2, 1), Vector3.new(0, 0, 0)},
	{"Head", Vector3.new(2, 1, 1), Vector3.new(0, 1.5, 0)},
	{"Left Arm", Vector3.new(1, 2, 1), Vector3.new(-1.5, 0, 0)},
	{"Right Arm", Vector3.new(1, 2, 1), Vector3.new(1.5, 0, 0)},
	{"Left Leg", Vector3.new(1, 2, 1), Vector3.new(-0.5, -2, 0)},
	{"Right Leg", Vector3.new(1, 2, 1), Vector3.new(0.5, -2, 0)},
}
local JOINTS = { -- name, part0, part1, C0, C1
	{"RootJoint", "HumanoidRootPart", "Torso", CFrame.new(0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 1, 0), CFrame.new(0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 1, 0)},
	{"Neck", "Torso", "Head", CFrame.new(0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 1, 0), CFrame.new(0, -0.5, 0, -1, 0, 0, 0, 0, 1, 0, 1, 0)},
	{"Left Shoulder", "Torso", "Left Arm", CFrame.new(-1, 0.5, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0), CFrame.new(0.5, 0.5, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0)},
	{"Right Shoulder", "Torso", "Right Arm", CFrame.new(1, 0.5, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0), CFrame.new(-0.5, 0.5, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0)},
	{"Left Hip", "Torso", "Left Leg", CFrame.new(-1, -1, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0), CFrame.new(-0.5, 1, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0)},
	{"Right Hip", "Torso", "Right Leg", CFrame.new(1, -1, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0), CFrame.new(0.5, 1, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0)},
}
local ATTACHMENTS = {
	Head = {HatAttachment = Vector3.new(0, 0.6, 0), HairAttachment = Vector3.new(0, 0.6, 0), FaceFrontAttachment = Vector3.new(0, 0, -0.6), FaceCenterAttachment = Vector3.new(0, 0, 0)},
	Torso = {NeckAttachment = Vector3.new(0, 1, 0), BodyFrontAttachment = Vector3.new(0, 0, -0.5), BodyBackAttachment = Vector3.new(0, 0, 0.5), LeftCollarAttachment = Vector3.new(-1, 1, 0), RightCollarAttachment = Vector3.new(1, 1, 0),
		WaistFrontAttachment = Vector3.new(0, -1, -0.5), WaistCenterAttachment = Vector3.new(0, -1, 0), WaistBackAttachment = Vector3.new(0, -1, 0.5)},
	["Left Arm"] = {LeftShoulderAttachment = Vector3.new(0, 1, 0), LeftGripAttachment = Vector3.new(0, -1, 0)},
	["Right Arm"] = {RightShoulderAttachment = Vector3.new(0, 1, 0), RightGripAttachment = Vector3.new(0, -1, 0)},
	["Left Leg"] = {LeftFootAttachment = Vector3.new(0, -1, 0)},
	["Right Leg"] = {RightFootAttachment = Vector3.new(0, -1, 0)},
}

-- An empty R6 character: a Humanoid, the parts and their joints.
local function blank(name)
	local model = Instance.new("Model")
	model.Name = name
	local root = Instance.new("Part")
	root.Name, root.Size, root.Transparency, root.CanCollide = "HumanoidRootPart", Vector3.new(2, 2, 1), 1, false
	root.TopSurface, root.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
	root.Parent = model
	for _, each in ipairs(BODY) do
		local part = Instance.new("Part")
		part.Name, part.Size, part.CFrame = each[1], each[2], CFrame.new(each[3])
		part.TopSurface, part.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
		part.BrickColor = BrickColor.new("Medium stone grey")
		part.CanCollide = each[1] == "Torso" or each[1] == "Head"
		for attachment, at in pairs(ATTACHMENTS[each[1]]) do
			local object = Instance.new("Attachment")
			object.Name, object.Position = attachment, at
			object.Parent = part
		end
		part.Parent = model
	end
	local mesh = Instance.new("SpecialMesh")
	mesh.MeshType, mesh.Scale = Enum.MeshType.Head, Vector3.new(1.25, 1.25, 1.25)
	mesh.Parent = model.Head
	local face = Instance.new("Decal")
	face.Name, face.Face, face.Texture = "face", Enum.NormalId.Front, "rbxasset://textures/face.png"
	face.Parent = model.Head
	for _, each in ipairs(JOINTS) do
		local joint = Instance.new("Motor6D")
		joint.Name, joint.Part0, joint.Part1, joint.C0, joint.C1 = each[1], model[each[2]], model[each[3]], each[4], each[5]
		joint.MaxVelocity = 0.1
		joint.Parent = joint.Part0
	end
	model.PrimaryPart = model.Head
	local humanoid = Instance.new("Humanoid")
	humanoid.Parent = model
	return model, humanoid
end

-- Hats: their Handle is welded where the two attachments of the same name meet.
local function wear(model, accessory)
	local handle = accessory:FindFirstChild("Handle")
	if not handle then return end
	local own = handle:FindFirstChildOfClass("Attachment")
	local place = own and model:FindFirstChild(own.Name, true)
	local part, at, by = model.Head, CFrame.new(0, 0.5, 0), CFrame.new()
	if place and place:IsA("Attachment") and not place:IsDescendantOf(accessory) then
		part, at, by = place.Parent, place.CFrame, own.CFrame
	elseif accessory:IsA("Accoutrement") then
		by = accessory.AttachmentPoint
	end
	handle.CanCollide, handle.Anchored = false, false
	handle.CFrame = part.CFrame * at * by:inverse()
	local weld = Instance.new("Weld")
	weld.Name, weld.Part0, weld.Part1, weld.C0, weld.C1 = "AccessoryWeld", part, handle, at, by
	weld.Parent = handle
	accessory.Parent = model
end

local PARTS_OF = {HeadColor = "Head", TorsoColor = "Torso", LeftArmColor = "Left Arm", RightArmColor = "Right Arm", LeftLegColor = "Left Leg", RightLegColor = "Right Leg"}

-- A character that looks like this player, in front of nobody yet: set its
-- PrimaryPart's place and its Parent. userId: anybody's.
local function characterOf(userId)
	userId = typeof(userId) == "Instance" and userId.UserId or tonumber(userId)
	if not userId then error("CreateCharacter needs a player or a user ID", 3) end
	local look
	local ok, problem = Special.Retry(3, function() look = Players:GetCharacterAppearanceAsync(userId) end)
	if not ok then error("CreateCharacter: the look of " .. userId .. " could not be loaded: " .. tostring(problem), 3) end
	local named, name = pcall(function() return Players:GetNameFromUserIdAsync(userId) end)
	local model = blank(named and name or "Character")
	for _, item in ipairs(look:GetChildren()) do
		if item:IsA("Accoutrement") then
			wear(model, item)
		elseif item:IsA("BodyColors") then
			for property, part in pairs(PARTS_OF) do model[part].BrickColor = item[property] end
			item.Parent = model
		elseif item:IsA("Decal") then
			model.Head.face:Destroy()
			item.Name = "face"
			item.Parent = model.Head
		elseif item:IsA("DataModelMesh") then
			model.Head.Mesh:Destroy()
			item.Name = "Mesh"
			item.Parent = model.Head
		elseif item:IsA("Clothing") or item:IsA("ShirtGraphic") or item:IsA("CharacterMesh") then
			item.Parent = model
		end
	end
	look:Destroy()
	return model
end
method("CreateCharacter", characterOf)
function F.CreateHumanoidModelFromUserId(players, userId)
	if players ~= Players then return players:CreateHumanoidModelFromUserId(userId) end
	return characterOf(userId)
end

-- Plays an animation on a character, tool holder or NPC. -> the AnimationTrack
method("PlayAnimation", function(character, id, options)
	options = options or {}
	local humanoid = (character:IsA("Humanoid") or character:IsA("AnimationController")) and character or character:FindFirstChildOfClass("Humanoid") or character:FindFirstChildOfClass("AnimationController")
	if not humanoid then error("PlayAnimation needs a character with a Humanoid", 2) end
	local animation = Instance.new("Animation")
	animation.AnimationId = type(id) == "number" and "rbxassetid://" .. id or tostring(id)
	local track = humanoid:LoadAnimation(animation)
	if options.Looped ~= nil then track.Looped = options.Looped end
	if options.Priority then track.Priority = options.Priority end
	track:Play(options.FadeTime or 0.1, options.Weight or 1, options.Speed or 1)
	return track
end)
