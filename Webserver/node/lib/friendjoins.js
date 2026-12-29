'use strict';

// Lua each game server runs (lib/hosting.js startGameJob): "Your friend X has
// joined the game." in the chat of X's friends who are already in the server,
// the words of Roblox's own FriendJoinNotifier. RCC 0.300's chat lacks that
// module, so this one is added to Chat.ChatModules, where the chat runs
// whatever it finds. The module only writes the line; who is told comes from
// the script here, one question to users/filter-friends for each join.
// Not Player:IsFriendsWith: it keeps its first answer for as long as the
// server runs. Not GetFriendsAsync: it counts toward the game's 500 requests
// a minute, and Jailbreak alone uses those up.
// A game that runs its own copy of the module keeps it, and its
// ChatSettings.ShowFriendJoinNotification = false turns this one off.

const MODULE = `return function(chatService)
  local settings = require(game:GetService("Chat"):WaitForChild("ClientChatModules"):WaitForChild("ChatSettings"))
  if settings.ShowFriendJoinNotification == false then return end
  script:WaitForChild("Joined").Event:connect(function(friend, joined)
    local speaker = chatService:GetSpeaker(friend)
    if speaker then speaker:SendSystemMessage("Your friend " .. joined .. " has joined the game.", "System", { ChatColor = Color3.new(1, 1, 1) }) end
  end)
end`;

// Not every game has the 2017 chat: after a minute without it, nothing is added.
function friendJoinCall(domain) {
  if (domain === null) return '';
  return `spawn(function()
  local players, chat = game:GetService("Players"), game:GetService("Chat")
  local modules
  for i = 1, 60 do
    modules = chat:FindFirstChild("ChatModules")
    if modules then break end
    wait(1)
  end
  if not modules or modules:FindFirstChild("FriendJoinNotifier") then return end
  local m = Instance.new("ModuleScript")
  m.Name = "FriendJoinNotifier"
  m.Archivable = false
  m.Source = [==[${MODULE}]==]
  local tell = Instance.new("BindableEvent", m)
  tell.Name = "Joined"
  m.Parent = modules
  players.PlayerAdded:connect(function(joined)
    if joined.userId < 1 then return end
    local others = {}
    for _, p in pairs(players:GetPlayers()) do
      if p ~= joined and p.userId > 0 then table.insert(others, p.userId) end
    end
    if #others == 0 then return end
    local ok, answer = pcall(function() return game:HttpGetAsync(${JSON.stringify(`http://${domain}/users/filter-friends?userId=`)} .. joined.userId .. "&otherUserIds=" .. table.concat(others, ",")) end)
    if not ok or type(answer) ~= "string" then return end
    for id in answer:gmatch('"Id":(%d+)') do
      local friend = players:GetPlayerByUserId(tonumber(id))
      if friend then tell:Fire(friend.Name, joined.Name) end
    end
  end)
end)`;
}

module.exports = { friendJoinCall };
