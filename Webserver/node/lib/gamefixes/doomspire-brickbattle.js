'use strict';

// Doomspire Brickbattle. The copy took Roblox's services from modules under
// ReplicatedStorage that were not saved with it, so scores, passes, badges and
// points stopped at the first line.

module.exports = {
  game: 'Doomspire Brickbattle',
  marks: ['BrickBattleChatTags', 'Doomspire Band-Aid'],
  passes: [4422298, 4432678, 4438755, 4438853, 4440015],
  scripts: [
    { name: 'saved scores', pairs: [
      ['local DS=require(game:GetService("ReplicatedStorage").DataStoreService)', 'local DS=game:GetService("DataStoreService")'],
    ] },
    { name: 'game passes', pairs: [
      ['local MPS=require(game:GetService("ReplicatedStorage").MarketPlaceService)', 'local MPS=game:GetService("MarketplaceService")'],
    ] },
    // An award takes 2017 five seconds: side by side, or each winner holds up the next round.
    { name: 'points for the winners', pairs: [
      ['pcall(function() require(game:GetService("ReplicatedStorage").PointsService):AwardPoints(p[q].userId, 100) end)',
        'local winner=p[q].userId pcall(coroutine.wrap(function() game:GetService("PointsService"):AwardPoints(winner, 100) end))'],
    ] },
    // Without the group service the whole script stopped: no KOs, no WOs and no respawn.
    { name: 'KOs, WOs and respawn', pairs: [
      ['local GroupService=require(game:GetService("ReplicatedStorage").GroupService)', 'local GroupService=game:GetService("GroupService")'],
      ['local BadgeService=require(game:GetService("ReplicatedStorage").LuawebService)', 'local BadgeService=game:GetService("BadgeService")'],
    ] },
    // It asks at every touch of a wall: once a player is enough.
    { name: 'lobby badge', pairs: [
      ['local BadgeService=require(game:GetService("ReplicatedStorage").LuawebService)', 'local BadgeService=game:GetService("BadgeService") local asked={}'],
      ['BadgeService:AwardBadge(p.UserId,BadgeId)', 'if not asked[p.UserId] then asked[p.UserId]=true BadgeService:AwardBadge(p.UserId,BadgeId) end'],
    ] },
    // 2017 has no Beam: the ball works without the line that shows its path.
    { name: 'Superball without its path', pairs: [
      ['local beam=iNew("Beam")', 'local beamOk,beam=pcall(iNew,"Beam") if not beamOk then beam={Parent=terrain} end'],
    ] },
  ],
};
