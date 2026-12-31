-- == LinearVelocity, AngularVelocity, RigidConstraint ==

local function placeOf(attachment)
	local part = attachment and partOf(attachment)
	return part and part.CFrame * attachment.CFrame
end

-- What LinearVelocity is to do -> which way, and how strong along each axis.
local AXES = {X = Vector3.new(1, 0, 0), Y = Vector3.new(0, 1, 0), Z = Vector3.new(0, 0, 1)}
local function strength(way, force)
	return Vector3.new(way.X ~= 0 and math.abs(way.X) * force or 0, way.Y ~= 0 and math.abs(way.Y) * force or 0, way.Z ~= 0 and math.abs(way.Z) * force or 0)
end
local function wayOf(now, place)
	local force = now.ForceLimitsEnabled and now.MaxForce or math.huge
	local function turned(way) return place and place:vectorToWorldSpace(way) or way end
	if now.VelocityConstraintMode == "Line" then
		local line = turned(now.LineDirection.magnitude > 0 and now.LineDirection.unit or AXES.X)
		return line * now.LineVelocity, strength(line, force)
	elseif now.VelocityConstraintMode == "Plane" then
		local a, b = turned(now.PrimaryTangentAxis), turned(now.SecondaryTangentAxis)
		return a * now.PlaneVelocity.X + b * now.PlaneVelocity.Y, strength(Vector3.new(math.max(math.abs(a.X), math.abs(b.X)), math.max(math.abs(a.Y), math.abs(b.Y)), math.max(math.abs(a.Z), math.abs(b.Z))), force)
	end
	return turned(now.VectorVelocity), Vector3.new(force, force, force)
end

local function mover(property, class, both, set)
	return {both = function()
		local object, now = Instance.new(class), nil
		object.Name = "SpecialService" .. property
		object.P = 5000
		local part = {}
		function part.step()
			local pointer = now.RelativeTo.Name ~= "World" and now[now.RelativeTo.Name] or nil
			set(object, both(now, pointer and placeOf(pointer) or nil))
		end
		function part.update(values)
			now = values
			local target = values.Enabled and partOf(values.Attachment0) or nil
			if target then part.step() end
			local before = object.Parent
			object.Parent = target
			-- (One that hung still would go on sleeping there.)
			if before and not target and not before.Anchored then before.Velocity = before.Velocity - Vector3.new(0, 0.1, 0) end
			-- In the attachment's own directions it follows the part's turns.
			stepping(part, target ~= nil and values.RelativeTo.Name ~= "World")
		end
		function part.remove() object:Destroy() end
		return part
	end}
end

behaviours.LinearVelocity = mover("VectorVelocity", "BodyVelocity", wayOf, function(object, way, force)
	if object.Velocity ~= way then object.Velocity = way end
	if object.MaxForce ~= force then object.MaxForce = force end
end)
behaviours.AngularVelocity = mover("AngularVelocity", "BodyAngularVelocity", function(now, place)
	return place and place:vectorToWorldSpace(now.AngularVelocity) or now.AngularVelocity, Vector3.new(now.MaxTorque, now.MaxTorque, now.MaxTorque)
end, function(object, way, force)
	if object.AngularVelocity ~= way then object.AngularVelocity = way end
	if object.MaxTorque ~= force then object.MaxTorque = force end
end)

behaviours.RigidConstraint = {both = function()
	local weld
	local part = {}
	function part.update(values)
		local a, b = partOf(values.Attachment0), partOf(values.Attachment1)
		local on = values.Enabled and a and b
		if on then
			local c0, c1 = values.Attachment0.CFrame, values.Attachment1.CFrame
			if weld and weld.Parent == a and weld.Part1 == b and weld.C0 == c0 and weld.C1 == c1 then return end
			if weld then weld:Destroy() end
			-- 2017 only pulls the parts together once one of them moves.
			if not b.Anchored then b.CFrame = a.CFrame * c0 * c1:inverse()
			elseif not a.Anchored then a.CFrame = b.CFrame * c1 * c0:inverse() end
			weld = Instance.new("Weld")
			weld.Name = "SpecialServiceWeld"
			weld.Part0, weld.Part1 = a, b
			weld.C0, weld.C1 = c0, c1
			weld.Parent = a
		elseif weld then
			weld:Destroy()
			weld = nil
		end
	end
	function part.remove() if weld then weld:Destroy() end end
	return part
end}

-- == Highlight ==

local MOST_PARTS = 200
behaviours.Highlight = {client = function(o)
	local now, root, joined, left
	local boxes, count = {}, 0
	local part = {}

	local function look(target, box)
		local size = target.Size
		if box.size ~= size then
			box.size = size
			if box.shape == "Ball" then
				box.fill.Radius = math.min(size.X, size.Y, size.Z) / 2 + 0.02
			elseif box.shape == "Cylinder" then
				box.fill.Radius, box.fill.Height = math.min(size.Y, size.Z) / 2 + 0.02, size.X + 0.04
			else
				box.fill.Size = size + Vector3.new(0.04, 0.04, 0.04)
			end
		end
		local shown = target.Transparency < 1
		box.fill.Color3, box.fill.Transparency = now.FillColor, now.FillTransparency
		box.fill.AlwaysOnTop = now.DepthMode ~= "Occluded"
		box.fill.Visible = shown and now.FillTransparency < 1
		box.outline.Color3, box.outline.Transparency = now.OutlineColor, now.OutlineTransparency
		box.outline.Visible = shown and now.OutlineTransparency < 1
	end
	local function take(target)
		if count >= MOST_PARTS or boxes[target] or not target:IsA("BasePart") or target:IsA("Terrain") then return end
		local shape = target:IsA("Part") and not target:FindFirstChildOfClass("SpecialMesh") and target.Shape.Name or "Block"
		local box = {shape = shape, outline = draw("SelectionBox", "Outline")}
		box.fill = draw(shape == "Ball" and "SphereHandleAdornment" or shape == "Cylinder" and "CylinderHandleAdornment" or "BoxHandleAdornment", "Fill")
		if shape == "Cylinder" then box.fill.CFrame = CFrame.Angles(0, math.pi / 2, 0) end
		box.fill.ZIndex, box.outline.LineThickness = 1, 0.04
		boxes[target] = box
		count = count + 1
		look(target, box)
		box.fill.Adornee, box.outline.Adornee = target, target
		box.fill.Parent, box.outline.Parent = screen, screen
		box.changed = target.Changed:connect(function(property)
			if property == "Size" or property == "Transparency" then look(target, box) end
		end)
	end
	local function leave(target)
		local box = boxes[target]
		if not box then return end
		boxes[target] = nil
		count = count - 1
		box.changed:disconnect()
		box.fill:Destroy()
		box.outline:Destroy()
	end
	local function clear()
		if joined then
			joined:disconnect()
			left:disconnect()
			joined = nil
		end
		for target in pairs(boxes) do leave(target) end
		root = nil
	end
	function part.update(values)
		now = values
		local object = values.Enabled and (values.Adornee or o.Parent) or nil
		if object ~= root then
			clear()
			root = object
			if object and object ~= workspace then
				take(object)
				for _, target in ipairs(helpers.GetDescendants(object)) do take(target) end
				joined = object.DescendantAdded:connect(take)
				left = object.DescendantRemoving:connect(leave)
			end
		else
			for target, box in pairs(boxes) do look(target, box) end
		end
	end
	part.remove = clear
	return part
end}

-- == Beam ==

-- A picture is shown by flat images, one for each side of a piece. They hold a
-- whole picture each, are as wide at both ends, and don't add light: a beam
-- with a picture that needs more is one color that shows half through.
behaviours.Beam = {client = function()
	local values, pieces, from, to, eye, picture, faint = nil, {}, nil, nil, nil, nil, nil
	local part = {}
	local function clear()
		for _, piece in ipairs(pieces) do
			for _, side in ipairs(piece) do side:Destroy() end
		end
		pieces, from, to = {}, nil, nil
	end
	function part.update(now)
		clear()
		values = now
		faint = now.Texture ~= ""
		picture = faint and now.LightEmission < 0.95 and math.abs(now.Width0 - now.Width1) <= math.max(now.Width0, now.Width1) / 2
		drawing(part, now.Enabled and now.Attachment0 ~= nil and now.Attachment1 ~= nil)
	end
	local function make(share)
		local piece = {}
		for i = 1, picture and not values.FaceCamera and 2 or 1 do
			local side = draw(picture and "ImageHandleAdornment" or "BoxHandleAdornment", "Beam")
			if picture then side.Image = values.Texture end
			local t = along(values.Transparency, share)
			side.Adornee = workspace.Terrain
			side.ZIndex = 0
			side.Color3 = along(values.Color, share)
			side.Transparency = faint and not picture and 1 - (1 - t) / 2 or t
			side.Parent = screen
			piece[i] = side
		end
		return piece
	end
	function part.draw()
		local a = placeOf(values.Attachment0)
		local b = a and placeOf(values.Attachment1)
		if not b then
			if #pieces > 0 then clear() end
			return
		end
		local camera = workspace.CurrentCamera.CoordinateFrame.p
		if a == from and b == to and (not values.FaceCamera or camera == eye) then return end
		from, to, eye = a, b, camera
		-- A cubic curve that leaves along each attachment's X axis.
		local p0, p3 = a.p, b.p
		local p1, p2 = p0 + a.rightVector * values.CurveSize0, p3 - b.rightVector * values.CurveSize1
		local count = values.Segments
		if picture then
			local times = values.TextureLength
			if values.TextureMode.Name ~= "Stretch" then times = (p3 - p0).magnitude / math.max(times, 0.01) end
			if values.CurveSize0 == 0 and values.CurveSize1 == 0 then count = 1 end
			count = math.max(count, math.floor(times + 0.5))
		end
		count = math.max(1, math.min(30, math.floor(count)))
		for i = count + 1, #pieces do
			for _, side in ipairs(pieces[i]) do side:Destroy() end
			pieces[i] = nil
		end
		local function point(t)
			local s = 1 - t
			return p0 * (s * s * s) + p1 * (3 * s * s * t) + p2 * (3 * s * t * t) + p3 * (t * t * t)
		end
		local before = p0
		for i = 1, count do
			local share = (i - 0.5) / count
			local piece = pieces[i]
			if not piece then
				piece = make(share)
				pieces[i] = piece
			end
			local here = point(i / count)
			local length = (here - before).magnitude
			if length > 0.001 then
				local middle, way = (before + here) / 2, (here - before).unit
				-- Its width goes along the attachments' Y axes.
				local side = values.FaceCamera and way:Cross(camera - middle) or a.upVector:lerp(b.upVector, share)
				side = side - way * side:Dot(way)
				if side.magnitude < 0.001 then side = way:Cross(a.rightVector) end
				if side.magnitude < 0.001 then side = way:Cross(Vector3.new(way.Z, way.X, way.Y)) end
				side = side.unit
				local top = side:Cross(way).unit
				local width = values.Width0 + (values.Width1 - values.Width0) * share
				if picture then
					-- An image looks along its -Z axis.
					for k, image in ipairs(piece) do
						local s, z = k == 1 and side or side * -1, k == 1 and top * -1 or top
						image.CFrame = CFrame.new(middle.X, middle.Y, middle.Z, s.X, -way.X, z.X, s.Y, -way.Y, z.Y, s.Z, -way.Z, z.Z)
						image.Size = Vector2.new(width, length + 0.02)
					end
				else
					piece[1].CFrame = CFrame.new(middle.X, middle.Y, middle.Z, side.X, top.X, -way.X, side.Y, top.Y, -way.Y, side.Z, top.Z, -way.Z)
					piece[1].Size = Vector3.new(width, 0.05, length + 0.02)
				end
			end
			before = here
		end
	end
	part.remove = clear
	return part
end}

-- == Atmosphere: 2017 has fog ==

behaviours.Atmosphere = {client = function(o)
	local before
	local part = {}
	function part.remove()
		if before then Lighting.FogStart, Lighting.FogEnd, Lighting.FogColor = before[1], before[2], before[3] end
		before = nil
	end
	function part.update(values)
		if o.Parent ~= Lighting then return part.remove() end
		before = before or {Lighting.FogStart, Lighting.FogEnd, Lighting.FogColor}
		local density = math.max(0, math.min(1, values.Density))
		Lighting.FogColor = values.Color
		Lighting.FogStart = 0
		Lighting.FogEnd = density <= 0 and 100000 or 250 + 12000 * (1 - density) ^ 4 / (1 + values.Haze * 0.3)
	end
	return part
end}
