'use strict';

// MeepCity. The copy lost its own web server and the places around the town.

module.exports = {
  game: 'MeepCity',
  marks: ['Server.Constants.PARTY_CREATE_RESPONSE.NAME_BLANK', 'require(script.MeepCityFilter)', 'Private.Classes.PlayerCollision.setCharacterCollision(true)'],
  scripts: [
    // Flower times are saved as absolute times, but the game's clock began at 0 with each server.
    { name: 'garden clock',
      all: true,
      pairs: [
        ['Server.APIServerTime = 0', 'Server.APIServerTime = os.time()'],
        ['Server.APIServerTime = Server.APIServerTime + 1;', 'Server.APIServerTime = os.time();'],
      ] },
    // The minute loop waited for that web server for ever (and offered it a list
    // of the players), so gardens never grew. It gets an empty answer.
    { name: 'minute loop without its web server',
      pairs: [
        ['repeat pcall(Retry) wait(1) until Response ~= nil', 'Response = { Unique = Server.UniqueInstanceId, BadSounds = {}, BannedPlayers = {} }'],
      ] },
    // Its list of parties was on that server too: the game's own error at once
    // instead of asking for a reserved server without end. Has to go when
    // parties are built.
    { name: 'no parties',
      pairs: [
        ['repeat pcall(Retry) wait() until ReserveId ~= nil', 'if true then return {Server.Constants.PARTY_CREATE_RESPONSE.ERROR, Response} end'],
      ] },
    { name: 'parties say so',
      pairs: [
        ['"An unknown error occured. Please try again."', '"Parties are not on this server."'],
      ] },
    // Star Ball is a place of its own that we do not have: OK does what CANCEL does.
    { name: 'no Star Ball',
      pairs: [
        ['Title = "PLAY STAR BALL? THIS WILL TELEPORT YOU TO THE GAME"', 'Title = "STAR BALL IS NOT ON THIS SERVER"'],
        ['TELEPORT_TO_PLACE = 478536157;', 'Private.Classes.UserControl.setUserControl(true); Private.Classes.PlayerCollision.setCharacterCollision(true); Private.PlayerData.IsBusy.Value = false; '
          + 'Private.LocalPlayer.Character.HumanoidRootPart.CFrame = Private.Classes.VirtualWorld.GetVisibleWorld():FindFirstChild("OutsideTunnelObject").CFrame; if true then return end'],
      ] },
    // The camera ignores what is more than 95 % transparent, and the block in the
    // doors of the houses is 99.9 % (the shops' 80 or 90): it went through the
    // closed door, and the screen was black until the player walked on.
    { name: 'camera stops at the house door',
      pairs: [
        ['Private.setCollisionOnDoorBuildingObject(DoorBuildingObject, true);', 'Private.setCollisionOnDoorBuildingObject(DoorBuildingObject, true); '
          + 'if DoorObject:FindFirstChild("Collision") then DoorObject.Collision.Transparency = math.min(.9, DoorObject.Collision.Transparency) end'],
      ] },
    // Who really dies has to join again: the town by its own number, not Roblox's
    // (a request every second and "LOADING.." for ever).
    { name: 'join again after a death, client',
      pairs: [
        ['Teleport( 370731277 )', 'Teleport( game.PlaceId )'],
      ] },
    { name: 'join again after a death, server',
      pairs: [
        ['370731277,\n\t\t\tPlayerObject,\n\t\t\t{', 'game.PlaceId, PlayerObject, {'],
      ] },
  ],
};
