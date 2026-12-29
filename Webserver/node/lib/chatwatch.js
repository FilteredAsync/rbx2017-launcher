'use strict';

// Lua each game server runs (lib/hosting.js startGameJob): what players say
// goes to this web server (/game/chat, lib/routes.js), where bad words turn
// into flags and strikes (lib/moderation.js). The text others read is censored
// separately, by the game server's own text filter (moderation/v2/filtertext).
// Player.Chatted fires on the server for the 2017 Lua chat and the old one, but
// for whispers and team chat too, without saying so. Which lines everybody could
// read is only known from the Lua chat's own SayMessageRequest: those are sent a
// second time, as "open", for lib/chatlines.js.
// Lines wait in a queue, so a slow web server never holds up a game; past 40
// waiting (20 for the second copies), the newest are left out. A strike can end in a ban: the answer
// then names the player, who is taken out at once.

function chatWatchCall(domain, joinKey) {
  if (domain === null || !joinKey) return '';
  const url = JSON.stringify(`http://${domain}/game/chat?key=${joinKey}`);
  return [
    'pcall(function()',
    '  local players = game:GetService("Players")',
    '  local http = game:GetService("HttpService")',
    `  local url = ${url}`,
    '  local waiting, sending = {}, false',
    '  local function sendAll()',
    '    if sending then return end',
    '    sending = true',
    '    while #waiting > 0 do',
    '      local line = table.remove(waiting, 1)',
    '      pcall(function()',
    '        local answer = game:HttpPostAsync(url, http:JSONEncode({ userId = tostring(line.id), text = line.text, open = line.open }), "application/json")',
    '        local kicks = http:JSONDecode(answer).kick',
    '        for _, entry in pairs(kicks) do',
    '          for _, p in pairs(players:GetPlayers()) do',
    '            if p.userId == entry.userId then p:Kick(entry.reason) end',
    '          end',
    '        end',
    '      end)',
    '    end',
    '    sending = false',
    '  end',
    '  local function say(id, text, open)',
    '    if type(text) ~= "string" or #text < 2 or #waiting >= (open and 20 or 40) then return end',
    '    table.insert(waiting, { id = id, text = string.sub(text, 1, 400), open = open })',
    '    sendAll()',
    '  end',
    '  local function watch(p)',
    '    local id = p.userId',
    '    p.Chatted:connect(function(text) say(id, text) end)',
    '  end',
    '  players.PlayerAdded:connect(watch)',
    '  for _, p in pairs(players:GetPlayers()) do watch(p) end',
    '  spawn(function()',
    '    local events = game:GetService("ReplicatedStorage"):WaitForChild("DefaultChatSystemChatEvents", 120)',
    '    local request = events and events:WaitForChild("SayMessageRequest", 120)',
    '    if not request then return end',
    '    request.OnServerEvent:connect(function(p, text, channel)',
    '      if channel == "All" then say(p.userId, text, true) end',
    '    end)',
    '  end)',
    'end)',
  ].join('\r\n');
}

module.exports = { chatWatchCall };
