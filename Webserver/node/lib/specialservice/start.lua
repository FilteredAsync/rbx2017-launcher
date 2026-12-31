-- == Start ==

for name, service in pairs(services) do Special[name] = service end

local function startClient()
	playerGui = Players.LocalPlayer:WaitForChild("PlayerGui")
	drawing = running(RunService.RenderStepped, "draw")
	for _, start in ipairs(whenClient) do start() end
	clientReady = true
	for _, entry in pairs(entries) do check(entry) end
end

-- Studio's Radon plugin only reads and writes the instances of the place.
if script.Name == "SpecialServiceEditor" then return Special end

if isClient and Players.LocalPlayer then
	if Players.LocalPlayer:FindFirstChild("PlayerGui") then
		startClient()
		watch()
	else
		spawn(function()
			startClient()
			watch()
		end)
	end
else
	watch()
	-- Studio's Play Solo is server and client at once, and its scripts start
	-- before there is a player. (Run has no player at all.)
	if isClient then
		spawn(function()
			while not Players.LocalPlayer do Players.PlayerAdded:wait() wait() end
			startClient()
		end)
	end
end
