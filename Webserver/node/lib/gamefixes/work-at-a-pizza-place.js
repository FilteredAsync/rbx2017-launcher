'use strict';

// Work at a Pizza Place.

const THUMB = 'http://www.roblox.com/Thumbs/Asset.ashx?Width=110&Height=110&AssetID=';
const PICTURE = 'http://www.roblox.com/asset/?id=';

module.exports = {
  game: 'Work at a Pizza Place',
  marks: ['LocalTutorial', 'TutorialService', 'Glider_LocalMain'],
  place: [
    // Thirteen names with money, reset and ghost powers. They come alive as soon
    // as the place knows itself (below), and anybody can register them here.
    { name: 'no admins by name', kind: 'script', script: 'Enums', regex: true, find: '^Enums\\.Admins = \\{[^}]*\\}', replace: 'Enums.Admins = {}' },
    { name: 'no jumping by name', kind: 'script', script: 'Teleport', regex: true, find: '^if player\\.Name == .* then$', replace: 'if false then' },
    { name: 'glitch reports to an outside address', kind: 'script', script: 'Main', regex: true, find: 'print\\(game:GetService\\("HttpService"\\):PostAsync\\("http://[^"]*",.*\\)\\)$', replace: '-- was sent to an address outside' },
    // The island is another place, which is not here.
    { name: 'pad to Party Island', kind: 'remove', at: 'Workspace', className: 'Model', objectName: 'Teleport to Party Island' },
    // The same private animations as below, on the customers.
    ...[['Bye', 128777973], ['Glee', 129423030], ['Hi', 128777973]].map(([name, id]) => ({
      name: `customers: ${name}`, kind: 'property', at: 'ServerStorage.Customers.CustomerTemplate.Head', className: 'Animation', objectName: name, property: 'AnimationId', value: `${PICTURE}${id}` })),
  ],
  scripts: [
    // Everything that is not Roblox's own place number counted as a test place:
    // nothing was saved and the shop used test products.
    { name: 'place number', pairs: [['Enums.PizzaPlaceId =  192800', 'Enums.PizzaPlaceId = game.PlaceId']] },
    // The sound of the upgrade is gone, so its time stays at 0.
    { name: 'house upgrade', pairs: [
      ['while sound.TimePosition < 3.3 do wait() end', 'local t0 = tick() while sound.TimePosition < 3.3 and tick() - t0 < 4 do wait() end'],
    ] },
    // Three pictures of pizzas that all looked the same; the toppings have their
    // own. The tutorial finds an order by its picture.
    { name: 'pizza pictures', pairs: [
      [`order_board_decals = {"${THUMB}168541857",\n\t"${THUMB}168540808",\n\t"${THUMB}168541778",`, [
        'do',
        '\tlocal pictures = {["168541857"]="167850840", ["168540808"]="167850850", ["168541778"]="167850856"}',
        '\tlocal function change(object)',
        '\t\tfor _, child in ipairs(object:GetChildren()) do',
        '\t\t\tif child:IsA("ImageLabel") or child:IsA("ImageButton") then',
        '\t\t\t\tlocal id = child.Image:match("Thumbs/Asset.ashx.*=(%d+)$")',
        `\t\t\t\tif id and pictures[id] then child.Image = "${PICTURE}" .. pictures[id] end`,
        '\t\t\tend',
        '\t\t\tchange(child)',
        '\t\tend',
        '\tend',
        '\tchange(workspace) change(game.ReplicatedStorage) change(game.StarterGui)',
        'end',
        `order_board_decals = {"${PICTURE}167850840",\n\t"${PICTURE}167850850",\n\t"${PICTURE}167850856",`,
      ].join('\n')],
    ] },
    { name: 'pizza picture in the tutorial', pairs: [[`cell.SG.ImageLabel.Image == "${THUMB}168540808"`, `cell.SG.ImageLabel.Image == "${PICTURE}167850850"`]] },
    // The direction of no movement is not a number: the player vanished and the screen went black.
    { name: 'hang glider', pairs: [
      ['(veloXZ.unit *', '(veloXZ / math.max(0.001, veloXZ.magnitude) *'],
      ['(Vector3.new(0, velo.y, 0).unit *', '(Vector3.new(0, velo.y, 0) / math.max(0.001, Vector3.new(0, velo.y, 0).magnitude) *'],
    ] },
    // These animations are private; Roblox's own R6 ones do the same.
    { name: 'emotions', pairs: [
      ['Bye = {R6 = 154179312', 'Bye = {R6 = 128777973'],
      ['Glee = {R6 = 154159852', 'Glee = {R6 = 129423030'],
      ['Hi = {R6 = 154179312', 'Hi = {R6 = 128777973'],
      ['Laugh = {R6 = 154166518, R15 = 867167112', 'Laugh = {R6 = 129423131, R15 = 867167112'],
      ['Point = {R6 = 154188723, R15 = 867172216', 'Point = {R6 = 128853357, R15 = 867172216'],
    ] },
    // R6 has none for swimming: Roblox's own script takes running and standing.
    { name: 'swimming', pairs: [
      ['Swim = {R6 = 865902879', 'Swim = {R6 = 180426354'],
      ['SwimIdle = {R6 = 865918502', 'SwimIdle = {R6 = 180435571'],
    ] },
    // A pass that says "Owned" could be bought again: the Robux were gone for nothing.
    { name: 'owned passes', pairs: [
      ['if not Enums.FreeMode and not Enums.Admins[player.Name]', 'if itemData.Owned then return end\n\t\t\t\tif not Enums.FreeMode and not Enums.Admins[player.Name]'],
    ] },
    { name: 'error reports to an outside address', pairs: [
      ['local function RecordError(message,trace,scriptObject,touchEnabled)\n', 'local function RecordError(message,trace,scriptObject,touchEnabled)\n\tdo return end\n'],
    ] },
  ],
};
