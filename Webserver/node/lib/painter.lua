-- Pictures of characters, drawn by the game server program (lib/painter.js
-- sends this with a call of picture()). Answers: what it put on, in numbers,
-- then one PNG (base64) per view.
local BASE = "http://localhost./"
local Click = game:GetService("ThumbnailGenerator")
-- Nothing worn may run a script here.
game:GetService("ScriptContext").ScriptsDisabled = true
game:GetService("ContentProvider"):SetBaseUrl(BASE)
game:GetService("InsertService"):SetAssetUrl(BASE .. "Asset/?id=%d")
game:GetService("InsertService"):SetAssetVersionUrl(BASE .. "Asset/?assetversionid=%d")

-- Daylight from the front, with soft shadows.
do
	local light = game:GetService("Lighting")
	light.GeographicLatitude = -45
	light.TimeOfDay = "11:00:00"
	light.Brightness = 0.6
	light.Ambient = Color3.new(0.5, 0.5, 0.5)
	light.OutdoorAmbient = Color3.new(0.5, 0.5, 0.5)
end

-- The direction Roblox's own pictures looked from.
local FROM = Vector3.new(-0.406, 0.406, -0.819).unit

local function camera(parent, eye, at, view)
	local old = parent:FindFirstChild("ThumbnailCamera")
	if old then old:Destroy() end
	local c = Instance.new("Camera")
	c.Name = "ThumbnailCamera"
	c.CameraType = Enum.CameraType.Scriptable
	c.CoordinateFrame = CFrame.new(eye, at)
	c.FieldOfView = view
	c.Parent = parent
end

-- The first tool worn, held as in a game: its arm is up.
local function hold(c, id)
	local tool
	for _, x in pairs(game:GetObjects(BASE .. "asset/?id=" .. id)) do
		if x:IsA("Tool") then tool = x break end
	end
	if not tool then return end
	tool.Parent = c
	local torso, arm = c:FindFirstChild("Torso"), c:FindFirstChild("RightUpperArm")
	local joint = torso and torso:FindFirstChild("Right Shoulder") or arm and arm:FindFirstChild("RightShoulder")
	if not joint then return end
	if torso then
		joint.CurrentAngle = math.pi / 2
		joint.DesiredAngle = math.pi / 2
	else
		joint.C1 = joint.C1 * CFrame.Angles(-math.pi / 2, 0, 0)
	end
end

local function count(c)
	local n = {hats = 0, clothes = 0, parts = 0}
	for _, x in pairs(c:GetChildren()) do
		if x:IsA("Accoutrement") then n.hats = n.hats + 1
		elseif x:IsA("Shirt") or x:IsA("Pants") or x:IsA("ShirtGraphic") then n.clothes = n.clothes + 1
		elseif x:IsA("CharacterMesh") then n.parts = n.parts + 1 end
	end
	return "hats=" .. n.hats .. " clothes=" .. n.clothes .. " parts=" .. n.parts
end

-- From the shoulders to the top of the hat; a tall hat gets at most twice the
-- usual room.
local function headCamera(c, head)
	local low, top = head.Position.y - 1, head.Position.y + 0.85
	for _, x in pairs(c:GetChildren()) do
		local h = x:IsA("Accoutrement") and x:FindFirstChild("Handle")
		if h and (h.Position - head.Position).magnitude < 3 and h.Size.magnitude < 7 then
			top = math.max(top, h.Position.y + h.Size.y / 2 + 0.1)
		end
	end
	local tall = math.min((top - low) * 1.06, 3.4)
	local at = Vector3.new(head.Position.x, low + tall / 2, head.Position.z)
	local from = (CFrame.Angles(0, math.rad(14), 0) * Vector3.new(0, 0, -1) + Vector3.new(0, 0.1, 0)).unit
	camera(c, at + from * 6, at, math.deg(2 * math.atan(tall / 2 / 6)))
end

-- job: { look = address of the avatar, gear = asset ID or nil,
--        views = { { kind = "full", size, fov, far } or { kind = "head", size } } }
function picture(job)
	local player = game:GetService("Players"):CreateLocalPlayer(0)
	player.CharacterAppearance = job.look
	player:LoadCharacterBlocking()
	local c = player.Character
	local head, root = c:FindFirstChild("Head"), c:FindFirstChild("HumanoidRootPart")
	if job.gear then pcall(hold, c, job.gear) end
	local out = {count(c)}
	for _, view in ipairs(job.views) do
		if view.kind == "head" then
			headCamera(c, head)
		else
			local mid = Vector3.new(root.Position.x, (head.Position.y + 0.6 + root.Position.y - 3) / 2, root.Position.z)
			camera(c, mid + FROM * view.far, mid, view.fov)
		end
		-- format, width, height, no sky, not cropped by the engine
		out[#out + 1] = Click:Click("PNG", view.size, view.size, true, false)
	end
	return unpack(out)
end
