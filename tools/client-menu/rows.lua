-- Two more rows at the bottom of Esc > Settings: the frame rate and the
-- shaders. This stands in for the client's own GameSettings page, which is now
-- called GameSettingsPage and does all the rest. tools/patch-client-menu.py puts
-- it into the client, luac.py says which Lua it may use.
--
-- Only the client's own scripts get at what is used here:
--   settings().TaskScheduler.ThrottledJobSleepTime, which did nothing in this
--   client and now talks to the code patch-client-menu.py puts in and to the
--   shaders (radonfx.dll):
--     set to -t     a frame every t seconds, at least 60 a second
--     set to 1 to 5 this level of shaders
--     reads as      0: no shaders in this game, else the level (9: the card
--                   cannot do them) + 10 * the rate the launcher chose, 1 to 5
--   GameSettings' tutorial states, which the client saves when it closes and
--   loads in the next game. The launcher reads and writes them too.
local RATES = { "60", "120", "144", "240", "Unlimited" }
local LEVELS = { "Off", "Low", "Medium", "High", "Ray tracing" }
local SMALLEST = 0.0001
local CARD = 9

local Settings = game:GetService("CoreGui"):WaitForChild("RobloxGui"):WaitForChild("Modules"):WaitForChild("Settings")
local page = require(Settings:WaitForChild("Pages"):WaitForChild("GameSettingsPage"))

local fine, problem = pcall(function()
	local utility = require(Settings:WaitForChild("Utility"))
	local store = UserSettings().GameSettings
	local link = settings():GetService("TaskScheduler")

	local function kept(name, values)
		for i = 1, #values do
			if store:GetTutorialState(name .. values[i]) then
				return i
			end
		end
		return 1
	end
	local function keep(name, values, index)
		for i = 1, #values do
			store:SetTutorialState(name .. values[i], i == index)
		end
	end

	local rate, level = kept("RadonRate", RATES), kept("RadonShaders", LEVELS)
	local seenRate, seenLevel = 0, 0

	local rateFrame, rateLabel, rateRow = utility:AddNewRow(page, "Frame Rate Limit", "Selector", RATES, rate)
	local levelFrame, levelLabel, levelRow = utility:AddNewRow(page, "Shaders", "Selector", LEVELS, level)

	local function useRate()
		link.ThrottledJobSleepTime = -math.max(SMALLEST, 1 / (tonumber(RATES[rate]) or math.huge))
	end
	local function showLevel()
		if seenLevel == CARD then
			levelLabel.Text = "Shaders (card too old)"
		elseif seenLevel == 0 and level > 1 then
			levelLabel.Text = "Shaders (next game)"
		else
			levelLabel.Text = "Shaders"
		end
	end

	-- What the launcher or F8 changed meanwhile.
	local function look()
		local state = link.ThrottledJobSleepTime
		local nowLevel = state % 10
		local nowRate = (state - nowLevel) / 10
		if nowLevel ~= seenLevel then
			seenLevel = nowLevel
			if LEVELS[nowLevel] and nowLevel ~= level then
				level = nowLevel
				keep("RadonShaders", LEVELS, level)
				levelRow:SetSelectionIndex(level)
			end
			if nowLevel == CARD then
				levelRow:SetInteractable(false)
			end
			showLevel()
		end
		if nowRate ~= seenRate then
			seenRate = nowRate
			if RATES[nowRate] and nowRate ~= rate then
				rate = nowRate
				keep("RadonRate", RATES, rate)
				rateRow:SetSelectionIndex(rate)
			end
		end
	end

	rateRow.IndexChanged:connect(function(index)
		if index ~= rate then
			rate = index
			keep("RadonRate", RATES, rate)
			useRate()
		end
	end)
	levelRow.IndexChanged:connect(function(index)
		if index ~= level then
			level = index
			keep("RadonShaders", LEVELS, level)
			if seenLevel ~= 0 then
				link.ThrottledJobSleepTime = level
			end
			showLevel()
		end
	end)

	look()
	useRate()
	showLevel()
	spawn(function()
		-- The client keeps its last 1000 downloads in memory, though they are on
		-- the disk too: 100 are enough, 20 to 30 MB less in a big game.
		wait(20)
		pcall(function()
			game:GetService("ContentProvider"):SetCacheSize(100)
		end)
	end)
	spawn(function()
		while wait(0.25) do
			look()
		end
	end)
end)
if not fine then
	print("The rows for the frame rate and the shaders: " .. tostring(problem))
end

return page
