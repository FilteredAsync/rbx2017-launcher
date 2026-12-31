-- == What the servers of a game share ==
--
-- MessagingService, MemoryStoreService and Players:BanAsync go through the
-- BindableFunction that Radon's start script puts into ServerStorage
-- (lib/gamelink.js). In Studio there is none: then it all happens in here.

local Http = game:GetService("HttpService")
local TeleportService = game:GetService("TeleportService")

local stores, messages, lastMessage, itemCount = {}, {}, 0, 0
local bans = {}
local function rank(sort) return type(sort) == "number" and 0 or type(sort) == "string" and 1 or 2 end
local function before(a, b)
	if rank(a.sort) ~= rank(b.sort) then return rank(a.sort) < rank(b.sort) end
	if a.sort ~= b.sort then return a.sort < b.sort end
	return a.key ~= nil and b.key ~= nil and a.key < b.key
end
local alone = {} -- the calls of lib/gamelink.js, for a server that is alone
function alone.publish(body)
	lastMessage = lastMessage + 1
	messages[#messages + 1] = {id = lastMessage, topic = body.topic, data = body.data, sent = os.time()}
	if #messages > 200 then table.remove(messages, 1) end
	return {ok = true}
end
function alone.poll(body)
	local list = {}
	for _, message in ipairs(messages) do
		if message.id > (body.since < 0 and lastMessage or body.since) then
			for _, topic in ipairs(body.topics) do
				if topic == message.topic then list[#list + 1] = message end
			end
		end
	end
	return {now = lastMessage, messages = list}
end
local ops = {}
function ops.set(items, body)
	local old = items[body.key]
	if body.version and (old and old.version or 0) ~= body.version then return {changed = true} end
	itemCount = itemCount + 1
	items[body.key] = {key = body.key, value = body.value, sort = body.sort, version = itemCount, ends = tick() + body.seconds}
	return {added = not old}
end
function ops.get(items, body) return items[body.key] or {version = 0} end
function ops.remove(items, body) items[body.key] = nil return {} end
local function listOf(items, order)
	local list = {}
	for _, item in pairs(items) do list[#list + 1] = item end
	table.sort(list, order)
	return list
end
function ops.range(items, body)
	local list, out = listOf(items, before), {}
	local function beside(item, edge, below)
		if not edge then return true end
		if edge.key == nil then
			local a, b = {sort = item.sort}, {sort = edge.sort}
			if below then return before(a, b) else return before(b, a) end
		end
		if below then return before(item, edge) else return before(edge, item) end
	end
	for i = 1, #list do
		local item = list[body.down and #list + 1 - i or i]
		if #out < body.count and beside(item, body.above, false) and beside(item, body.below, true) then out[#out + 1] = item end
	end
	return {items = out}
end
function ops.size(items, body)
	local n = 0
	for _, item in pairs(items) do if not (body.free and (item.hidden or 0) > tick()) then n = n + 1 end end
	return {size = n}
end
function ops.add(items, body)
	itemCount = itemCount + 1
	items[itemCount] = {key = itemCount, value = body.value, priority = body.priority, ends = tick() + body.seconds}
	return {}
end
function ops.read(items, body)
	local free, values, ids = {}, {}, {}
	for _, item in ipairs(listOf(items, function(a, b)
		if a.priority ~= b.priority then return a.priority > b.priority end
		return a.key < b.key
	end)) do
		if (item.hidden or 0) <= tick() and #free < body.count then free[#free + 1] = item end
	end
	if #free == 0 or (body.all and #free < body.count) then return {items = {}} end
	for i, item in ipairs(free) do
		item.hidden = tick() + body.hide
		values[i], ids[i] = item.value, tostring(item.key)
	end
	return {items = values, id = table.concat(ids, ",")}
end
function ops.done(items, body)
	for id in tostring(body.id):gmatch("%d+") do items[tonumber(id)] = nil end
	return {}
end
function alone.memory(body)
	local name = body.kind .. " " .. body.name
	stores[name] = stores[name] or {}
	for key, item in pairs(stores[name]) do if item.ends <= tick() then stores[name][key] = nil end end
	return ops[body.op](stores[name], body)
end
function alone.ban(body)
	local reason = body.reason or ""
	for _, id in ipairs(body.userIds) do
		bans[id] = bans[id] or {}
		table.insert(bans[id], 1, {ban = true, at = os.time(), seconds = body.seconds, reason = reason, note = body.note or "", active = true})
	end
	return {text = "You are banned from this game." .. (reason ~= "" and " " .. reason or "")}
end
function alone.unban(body)
	for _, id in ipairs(body.userIds) do if bans[id] then bans[id][1].active, bans[id][1].ban = false, false end end
	return {}
end
function alone.bans(body) return {bans = bans[body.userId] or {}} end

local bridge
local began = tick()
-- level: 3 when a script called what calls this
local function link(what, body, service, level)
	level = level or 3
	if not isServer then error(service .. " only works in Scripts, not in LocalScripts", level) end
	if bridge == nil then
		bridge = not RunService:IsStudio() and game:GetService("ServerStorage"):WaitForChild("RadonLink", 15) or false
	end
	if not bridge then return alone[what](body) end
	body = Http:JSONEncode(body)
	local text = bridge:Invoke(what, body)
	-- (A server is only known to Radon some seconds after it started.)
	local ends = math.max(tick() + 2, began + 30)
	while not text and tick() < ends do
		wait(1)
		text = bridge:Invoke(what, body)
	end
	if not text then error(service .. ": Radon did not answer. Try again", level) end
	local answer = Http:JSONDecode(text)
	if answer.error then error(service .. ": " .. answer.error, level) end
	return answer
end
-- A value as text. JSON has no mixed tables: a script should hear of that here.
local function encode(value, service)
	if value == nil then error(service .. ": the value can't be nil", 3) end
	local ok, text = pcall(function() return Http:JSONEncode({value}) end)
	if not ok or type(value) == "function" or type(value) == "userdata" then error(service .. ": " .. typeof(value) .. " can't be kept. Use numbers, texts, true, false and tables of them", 3) end
	return text
end
local function decode(text) return text and Http:JSONDecode(text)[1] end

-- == MessagingService ==

local Messaging = {Name = "MessagingService", ClassName = "MessagingService"}
services.MessagingService = Messaging
local topics, asking = {}, false
local function ask()
	if asking then return end
	asking = true
	spawn(function()
		local since = -1
		while next(topics) do
			local list = {}
			for topic in pairs(topics) do list[#list + 1] = topic end
			local ok, answer = pcall(link, "poll", {since = since, topics = list}, "MessagingService")
			if ok then
				since = answer.now
				for _, message in ipairs(answer.messages) do
					if topics[message.topic] then topics[message.topic]:Fire({Data = decode(message.data), Sent = message.sent}) end
				end
			end
			wait(ok and 1.5 or 5)
		end
		asking = false
	end)
end
function Messaging:PublishAsync(topic, message)
	link("publish", {topic = topic, data = encode(message, "MessagingService")}, "MessagingService")
end
function Messaging:SubscribeAsync(topic, callback)
	if not isServer then error("MessagingService only works in Scripts, not in LocalScripts", 2) end
	if type(callback) ~= "function" then error("MessagingService: SubscribeAsync needs a function", 2) end
	topic = tostring(topic)
	local signal = topics[topic] or newSignal()
	topics[topic] = signal
	local connection, count = signal:Connect(callback), 0
	signal.count = (signal.count or 0) + 1
	local stop = connection.Disconnect
	function connection:Disconnect()
		if not connection.Connected then return end
		stop(connection)
		signal.count = signal.count - 1
		if signal.count == 0 then topics[topic] = nil end
	end
	connection.disconnect = connection.Disconnect
	ask()
	return connection
end

-- == MemoryStoreService ==

local Memory = {Name = "MemoryStoreService", ClassName = "MemoryStoreService"}
services.MemoryStoreService = Memory
local NAME = "MemoryStoreService"
local function call(kind, name, op, body)
	body = body or {}
	body.kind, body.name, body.op = kind, name, op
	return link("memory", body, NAME, 4)
end
local function mapFunctions(map, name)
	local kind = map.ClassName == "MemoryStoreSortedMap" and "sorted" or "hash"
	name = kind .. ":" .. tostring(name)
	function map:GetAsync(key)
		local item = call("map", name, "get", {key = tostring(key)})
		if item.value == nil then return nil end
		return decode(item.value), item.sort
	end
	function map:SetAsync(key, value, seconds, sort)
		return call("map", name, "set", {key = tostring(key), value = encode(value, NAME), seconds = seconds, sort = sort}).added
	end
	-- change(old value, old sort key) -> new value, new sort key; nil leaves it.
	function map:UpdateAsync(key, change, seconds)
		key = tostring(key)
		for try = 1, 20 do
			local item = call("map", name, "get", {key = key})
			local value, sort = change(decode(item.value), item.sort)
			if value == nil then return nil end
			if not call("map", name, "set", {key = key, value = encode(value, NAME), seconds = seconds, sort = sort, version = item.version}).changed then return value, sort end
			wait(math.random() * 0.1 * try)
		end
		error(NAME .. ": other servers change " .. key .. " all the time. Try again", 2)
	end
	function map:RemoveAsync(key) call("map", name, "remove", {key = tostring(key)}) end
	function map:GetSizeAsync() return call("map", name, "size").size end
	return name
end
local function edge(bound)
	if type(bound) == "table" then return {key = bound.key, sort = bound.sortKey} end
	return bound ~= nil and {key = tostring(bound)} or nil
end
function Memory:GetSortedMap(given)
	local map = {ClassName = "MemoryStoreSortedMap"}
	local name = mapFunctions(map, given)
	function map:GetRangeAsync(direction, count, above, below)
		direction = typeof(direction) == "EnumItem" and direction.Name or direction
		local list = call("map", name, "range", {down = direction == "Descending", count = math.max(1, math.min(200, count or 100)), above = edge(above), below = edge(below)}).items
		for i, item in ipairs(list) do list[i] = {key = item.key, value = decode(item.value), sortKey = item.sort} end
		return list
	end
	return map
end
function Memory:GetHashMap(given)
	local map = {ClassName = "MemoryStoreHashMap"}
	local name = mapFunctions(map, given)
	-- Pages, as of a DataStore: GetCurrentPage, IsFinished, AdvanceToNextPageAsync.
	function map:ListItemsAsync(count)
		count = math.max(1, math.min(200, count or 100))
		local pages, now, more = {IsFinished = false}, {}, nil
		local function turn(after)
			local list = call("map", name, "range", {count = count, above = after and {key = after} or nil}).items
			now = {}
			for i, item in ipairs(list) do now[i] = {key = item.key, value = decode(item.value)} end
			more = list[count] and list[count].key
			pages.IsFinished = more == nil
		end
		function pages:GetCurrentPage() return now end
		function pages:AdvanceToNextPageAsync()
			if pages.IsFinished then error("No pages to advance to", 2) end
			turn(more)
		end
		turn(nil)
		return pages
	end
	return map
end
function Memory:GetQueue(given, hide)
	local queue, name = {ClassName = "MemoryStoreQueue"}, tostring(given)
	hide = hide or 30
	function queue:AddAsync(value, seconds, priority)
		call("queue", name, "add", {value = encode(value, NAME), seconds = seconds, priority = priority or 0})
	end
	function queue:ReadAsync(count, all, patience)
		local ends = (patience or -1) < 0 and math.huge or tick() + patience
		while true do
			local answer = call("queue", name, "read", {count = math.max(1, math.min(100, count or 1)), all = all == true, hide = hide})
			if #answer.items > 0 or tick() >= ends then
				local list = {}
				for i, text in ipairs(answer.items) do list[i] = decode(text) end
				return list, answer.id
			end
			wait(math.min(2, math.max(0.1, ends - tick())))
		end
	end
	function queue:RemoveAsync(id) if id then call("queue", name, "done", {id = id}) end end
	function queue:GetSizeAsync(free) return call("queue", name, "size", {free = free == true}).size end
	return queue
end

-- == Players:BanAsync ==

local function idsOf(config, what)
	local list = type(config) == "table" and config.UserIds
	if type(list) ~= "table" or #list == 0 then error("Players:" .. what .. " needs a table with UserIds = {...}", 3) end
	return list
end
function F.BanAsync(players, config)
	if players ~= Players then return players:BanAsync(config) end
	local ids = idsOf(config, "BanAsync")
	local answer = link("ban", {userIds = ids, seconds = config.Duration or -1, reason = config.DisplayReason, note = config.PrivateReason}, "Players:BanAsync")
	for _, id in ipairs(ids) do
		local player = Players:GetPlayerByUserId(id)
		if player then player:Kick(answer.text) end
	end
end
function F.UnbanAsync(players, config)
	if players ~= Players then return players:UnbanAsync(config) end
	link("unban", {userIds = idsOf(config, "UnbanAsync")}, "Players:UnbanAsync")
end
function F.GetBanHistoryAsync(players, userId)
	if players ~= Players then return players:GetBanHistoryAsync(userId) end
	local list = {}
	for i, entry in ipairs(link("bans", {userId = userId}, "Players:GetBanHistoryAsync").bans) do
		list[i] = {Ban = entry.ban, Duration = entry.seconds, StartTime = entry.at, DisplayReason = entry.reason, PrivateReason = entry.note, Active = entry.active}
	end
	return {IsFinished = true, GetCurrentPage = function() return list end, AdvanceToNextPageAsync = function() error("No pages to advance to", 2) end}
end

-- == TeleportService:TeleportAsync, Player:GetJoinData ==

function makers.TeleportOptions()
	local options = {ClassName = "TeleportOptions", Name = "TeleportOptions", ReservedServerAccessCode = "", ServerInstanceId = "", ShouldReserveServer = false}
	function options:SetTeleportData(data) options.data = data end
	function options:GetTeleportData() return options.data end
	function options:IsA(class) return class == "TeleportOptions" or class == "Instance" end
	function options:Destroy() end
	return options
end
-- What a game sends along stays with the servers, so a player can't change it.
local function luggage() return Memory:GetHashMap("__Teleport") end
function F.TeleportAsync(service, placeId, players, options)
	if service ~= TeleportService then return service:TeleportAsync(placeId, players, options) end
	if not isServer then error("TeleportAsync only works in Scripts, not in LocalScripts", 2) end
	if type(placeId) ~= "number" or type(players) ~= "table" or #players == 0 then error("TeleportAsync needs a place ID and a table of players", 2) end
	if RunService:IsStudio() then error("Players can't be teleported in Studio. Publish the game and try it there", 2) end
	options = options or {}
	local data, code = options.data, options.ReservedServerAccessCode
	if data ~= nil then
		for _, player in ipairs(players) do
			local ok, problem = pcall(function() luggage():SetAsync(player.UserId, {Data = data, From = game.PlaceId, To = placeId}, 180) end)
			if not ok then warn("SpecialService: " .. player.Name .. "'s teleport data was not sent: " .. tostring(problem)) end
		end
	end
	if options.ShouldReserveServer and (code == nil or code == "") then code = TeleportService:ReserveServer(placeId) end
	if code and code ~= "" then
		TeleportService:TeleportToPrivateServer(placeId, code, players, "", data)
	elseif options.ServerInstanceId and options.ServerInstanceId ~= "" then
		for _, player in ipairs(players) do TeleportService:TeleportToPlaceInstance(placeId, options.ServerInstanceId, player, "", data) end
	else
		for _, player in ipairs(players) do TeleportService:Teleport(placeId, player, data) end
	end
	return {ClassName = "TeleportAsyncResult", ReservedServerAccessCode = code or "", PrivateServerId = ""}
end
local arrived = setmetatable({}, {__mode = "k"})
function F.GetJoinData(player)
	if typeof(player) ~= "Instance" then return player:GetJoinData() end
	if not isServer then
		if player ~= Players.LocalPlayer then return {} end
		return {TeleportData = TeleportService:GetLocalPlayerTeleportData()}
	end
	if not arrived[player] then
		local ok, sent = pcall(function() return luggage():GetAsync(player.UserId) end)
		if ok and sent and sent.To == game.PlaceId then
			arrived[player] = {TeleportData = sent.Data, SourcePlaceId = sent.From}
			pcall(function() luggage():RemoveAsync(player.UserId) end)
		else
			arrived[player] = {}
		end
	end
	return arrived[player]
end
