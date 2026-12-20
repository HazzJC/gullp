"""Harbour gulls for Gullp!. Blender 5, local camera facing +Y, bird facing +X.
Run with -- wave sleep snip scan press shine fly listen cheer deliver, then node scripts/atlas.mjs.
Add 'test' to the arguments for a single pose of each bird.
"""
import bpy
import bmesh
import os
import sys
from math import pi, sin, cos, radians as rad
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
if 'OPTIX' in [item[0] for item in prefs.get_device_types(bpy.context)]:
    prefs.compute_device_type = 'OPTIX'
    prefs.refresh_devices()
    if any(d.type == 'OPTIX' for d in prefs.devices):
        for device in prefs.devices:
            device.use = device.type == 'OPTIX'
        scene.cycles.device = 'GPU'
scene.cycles.samples = 16
scene.cycles.max_bounces = 3
scene.cycles.use_denoising = True
scene.cycles.denoiser = 'OPTIX' if scene.cycles.device == 'GPU' else 'OPENIMAGEDENOISE'
scene.render.use_persistent_data = True
scene.render.film_transparent = True
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'Khronos PBR Neutral'
scene.world = bpy.data.worlds.new('Skylight')
scene.world.color = (.77, .89, 1.04)


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()


bpy.ops.object.camera_add(location=(0, -12, 3.7))
camera = scene.camera = bpy.context.object
camera.data.type = 'ORTHO'
aim(camera, (0, 0, 1.6))
for xyz, power, size, tint in [
        ((4, -3, 7), 320, 3, (1, .96, .88)),
        ((-3, -5, 3), 255, 4, (.84, .94, 1)),
        ((0, -4, -2), 95, 4, (.93, .95, 1)),
        ((-3, 3, 5), 270, 3, (.93, .97, 1))]:
    bpy.ops.object.light_add(type='AREA', location=xyz)
    lamp = bpy.context.object
    lamp.data.energy = power
    lamp.data.shape = 'DISK'
    lamp.data.size = size
    lamp.data.color = tint
    aim(lamp, (0, 0, 1.2))


def paint(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    color = tuple((int(rgb[i:i+2], 16) / 255)**2.2 for i in (0, 2, 4))
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Roughness'].default_value = .89
    shader.inputs['Specular IOR Level'].default_value = .13
    return mat


white = paint('Chalk', 'f6f9fc')
slate = paint('Mantle', '646d75')
black = paint('Primaries', '202631')
eye = paint('Eye', '111823')
gold = paint('Bill', 'ffb62c')
amber = paint('Webbing', 'ef971c')
red = paint('Enamel', 'ec4838')
steel = paint('Steel', 'a8c5d5')
blue = paint('Film', '147db9')
navy = paint('Ink', '163654')
teal = paint('Felt', '168e83')
glass = paint('Glass', '60d3e9')
foam = paint('Foam', 'fff2cf')


def joint(name, parent, xyz=(0, 0, 0)):
    pivot = bpy.data.objects.new(name, None)
    scene.collection.objects.link(pivot)
    pivot.parent = parent
    pivot.location = xyz
    return pivot


def mesh(name, parent, vertices, faces, mat):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(data)
    bm.free()
    data.materials.append(mat)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.parent = parent
    return obj


def loft(name, parent, rows, mat):
    # Each row is an ordered cross-section. Keep the broad planes intact.
    count = len(rows[0])
    faces = [tuple(range(count)), tuple(range((len(rows)-1)*count, len(rows)*count))]
    for j in range(len(rows)-1):
        for i in range(count):
            a = j*count + i
            b = j*count + (i+1) % count
            faces.append((a, b, b+count, a+count))
    return mesh(name, parent, [v for row in rows for v in row], faces, mat)


def profile(name, parent, sections, mat):
    # Vertical sections of a body running tail to breast.
    return loft(name, parent, [
        [(x, y + width*sin(i*pi/4), z + height*cos(i*pi/4)) for i in range(8)]
        for x, y, z, width, height in sections], mat)


def stack(name, parent, sections, mat, sides=8):
    return loft(name, parent, [
        [(x + rx*cos((i+.5)*2*pi/sides), y + ry*sin((i+.5)*2*pi/sides), z)
         for i in range(sides)] for z, x, y, rx, ry in sections], mat)


def panel(name, parent, points, depth, mat):
    return loft(name, parent, [[(x, y, z) for x, z in points] for y in (-depth, depth)], mat)


def block(name, parent, xyz, size, mat, bevel=0):
    x, y, z = size
    obj = panel(name, parent, [(-x, -z), (x, -z), (x, z), (-x, z)], y, mat)
    obj.location = xyz
    if bevel:
        cut = obj.modifiers.new('Chamfer', 'BEVEL')
        cut.width = bevel
        cut.segments = 1
    return obj


def ring(name, parent, xyz, radius, thick, mat):
    bpy.ops.mesh.primitive_torus_add(major_radius=radius, minor_radius=thick,
                                    major_segments=12, minor_segments=5)
    obj = bpy.context.object
    obj.name = name
    obj.parent = parent
    obj.location = xyz
    obj.rotation_euler.x = pi/2
    obj.data.materials.append(mat)
    return obj


def foot(rig, side):
    pivot = joint('Ankle', rig, (-.04+side*.046, side*.239, .055))
    stack('Shank', pivot, [
        (.012, 0, 0, .052, .059), (.21, -.042, 0, .053, .057),
        (.247, -.046, 0, .075, .072), (.32, -.04, 0, .075, .072),
        (.35, -.034, 0, .053, .057), (.74, .036, 0, .067, .069)], amber, 6)
    web = [(-.085, 0, -.039), (0, -.08, -.044), (.37, -.21, -.048),
           (.292, -.069, -.046), (.465, .006, -.05), (.30, .078, -.046),
           (.372, .217, -.049), (-.018, .075, -.038)]
    mesh('Webbed foot', pivot, web + [(.039, 0, .058)],
         [(i, (i+1) % 8, 8) for i in range(8)] + [tuple(range(8))], gold)
    return pivot


def folded_wing(torso, side):
    pivot = joint('Shoulder', torso, (.31, .425*side, .19))
    # A broad shoulder with a shallow crease along the folded flight feathers.
    def section(x, breadth, top, bottom):
        span = top-bottom
        return [(x, (breadth-.20*span)*side, bottom+span*.55),
                (x, (breadth-.11*span)*side, top),
                (x, breadth*side, bottom+.64*span),
                (x, (breadth-.025*span)*side, bottom+.30*span),
                (x, (breadth-.16*span)*side, bottom)]
    end = section(-1.395, -.068, -.053, -.257)
    loft('Folded wing', pivot, [
        section(.145, .152, .061, -.136),
        section(.013, .21, .284, -.302),
        section(-.33, .257, .301, -.497),
        section(-.74, .214, .206, -.512), end], slate)
    loft('Black primary', pivot, [end, section(-1.59, -.127, -.06, -.24),
          section(-1.895, -.201, -.131, -.176)], black)
    return pivot


def flying_wing(torso, side):
    root = joint('Elbow', torso, (.28, .30*side, .16))
    def spar(y, front, back, z, thickness):
        return [(front, y*side, z), (front-.18, y*side, z+thickness),
                (back, y*side, z-.03), (front-.22, y*side, z-thickness)]
    elbow = spar(.98, -.04, -.95, .11, .064)
    loft('Upper wing', root, [spar(0, .18, -.96, 0, .12),
         spar(.54, .22, -.88, .12, .106), elbow], slate)
    outer = joint('Wrist', root, (0, .98*side, .11))
    wrist = spar(.51, -.31, -.99, -.04, .05)
    loft('Outer wing', outer, [spar(0, -.04, -.95, 0, .064), wrist], slate)
    loft('Flight feathers', outer, [wrist, spar(.94, -.69, -1.12, -.105, .04),
          spar(1.25, -1.06, -1.17, -.16, .013)], black)
    return root, outer


def ease(start, end, t):
    u = min(1, max(0, (t-start)/(end-start)))
    return u*u*(3-2*u)


def build(job):
    origin = joint('Set', None)
    rig = joint('Gull', origin)
    torso = joint('Breast', rig, (0, 0, 1.07))
    profile('Body', torso, [
        (-1.18, 0, .04, .178, .127), (-.76, 0, .05, .408, .341),
        (-.32, 0, .02, .54, .507), (.19, 0, .035, .588, .589),
        (.58, 0, .155, .493, .575), (.91, 0, .31, .338, .416),
        (1.013, 0, .366, .173, .242)], white)
    profile('Tail', torso, [(-1.6, 0, -.035, .201, .016),
            (-1.03, 0, -.031, .35, .116), (-.78, 0, -.004, .298, .121)], white)
    head = joint('Neck', torso, (.577, 0, .57))
    stack('Neck and crown', head, [
        (-.29, -.012, 0, .437, .388), (.058, .03, 0, .394, .381),
        (.385, .008, 0, .332, .331), (.548, .056, 0, .416, .377),
        (.744, .064, 0, .437, .392), (.953, .052, 0, .384, .341),
        (1.085, .068, 0, .224, .219), (1.116, .092, 0, .116, .111)], white, 10)
    eyes = []
    for side in (-1, 1):
        pupil = block('Square eye', head, (.306, side*.323, .762),
                      (.065, .018, .052), eye)
        pupil.rotation_euler.z = rad(-side*36)
        eyes.append(pupil)
    beak = joint('Bill', head, (.395, 0, .611))
    # A blunt hooked tip and a high ridge give the bill a readable profile at 50px.
    loft('Upper bill', beak, [
        [(x, -w, z), (x, -w*.78, z+h*.71), (x, 0, z+h),
         (x, w*.78, z+h*.71), (x, w, z)]
        for x, w, z, h in [(-.054,.16,-.109,.26),(.14,.136,-.087,.154),
                           (.375,.096,-.117,.146),(.487,.067,-.183,.115)]], gold)
    jaw = joint('Jaw', beak, (0, 0, -.096))
    profile('Lower bill', jaw, [(0,0,-.014,.116,.067),(.204,0,-.019,.1,.044),
            (.386,0,-.053,.062,.025)], amber)
    feet = [foot(rig, i) for i in (-1, 1)]
    airborne = job in ('fly', 'deliver')
    wings = [flying_wing(torso, i) if airborne else folded_wing(torso,i) for i in (-1,1)]

    grip = joint('Grip', beak, (.35, 0, -.14))
    if job == 'listen':
        band = ring('Headband', head, (-.038, 0, .729), .454, .065, navy)
        band.rotation_euler.z = pi/2
        for side in (-1, 1):
            for y, radius, mat in [(.368, .248, navy), (.45, .213, red), (.51, .112, gold)]:
                pad = stack('Earpiece', head, [(-.048,0,0,radius,radius),(.045,0,0,radius,radius)], mat, 12)
                pad.rotation_euler.x = pi/2
                pad.location = (-.056, side*y, .67)
    if job == 'cheer':
        hat = joint('Party hat', head, (.025, 0, 1.018))
        for bottom, top, mat in [(0,.19,red),(.19,.32,foam),(.32,.53,red),(.53,.65,foam),(.65,.83,red)]:
            stack('Stripe', hat, [(h,0,0,.359-.412*h,.359-.412*h) for h in (bottom,top)], mat)
        stack('Pom', hat, [(.73,0,0,.064,.064),(.846,0,0,.143,.143),(.971,0,0,.062,.062)], gold)
    if job == 'deliver':
        letter = joint('Mail', grip)
        block('Envelope', letter, (0,0,-.354), (.514,.054,.346), gold, .036)
        panel('Flap', letter, [(-.493,-.044),(0,-.421),(.493,-.044)], .014, foam).location.y = -.055
        block('Seal', letter, (0,-.083,-.358), (.092,.02,.092), red, .013).rotation_euler.y = pi/4
    blades = []
    if job == 'snip':
        for i in (-1, 1):
            blade = joint('Blade pivot', grip, (.347, .033*i, -.063))
            panel('Shear', blade, [(-.222, .056), (.487, .055), (.623, -.022),
                  (.469, -.055), (-.204, -.047)], .029, steel)
            ring('Handle', blade, (-.297, 0, .093*i), .128, .047, red)
            blades.append(blade)
        block('Pin', grip, (.347,-.085,-.063), (.05,.021,.05), navy, .014)
    if job == 'scan':
        panel('Handle', grip, [(-.08,-.1),(.31,.177),(.36,.09),(-.025,-.176)], .054, navy)
        ring('Rim', grip, (.56,0,.257), .317, .056, navy)
        pane = [( .56+.29*cos(i*pi/6), .257+.29*sin(i*pi/6)) for i in range(12)]
        panel('Lens', grip, pane, .032, glass)
        panel('Reflection', grip, [(.345,.284),(.46,.451),(.526,.452),(.363,.218)], .037, white)
    if job == 'shine':
        block('Sponge', grip, (.1,0,-.135), (.338,.256,.119), gold, .041)
        block('Scouring pad', grip, (.1,0,-.278), (.338,.256,.054), teal, .018)
        for i in range(3):
            block('Bubbles', grip, (-.11+i*.16,-.255,-.133+i%2*.056), (.027,.007,.023), amber)
    if job == 'press':
        box = joint('Clapperboard', origin)
        block('Film', box, (0,0,.30), (.886,.518,.30), blue, .05)
        block('Slate', box, (0,0,.612), (.92,.55,.098), navy, .022)
        for i in range(-2,3):
            stripe=block('Stripe', box, (i*.344,-.551,.606), (.082,.008,.09), white)
            stripe.rotation_euler.y=rad(28)
        panel('Play', box, [(-.106,.094),(.189,.267),(-.106,.434)], .02, gold).location.y=-.52

    def pose(t):
        a = t*2*pi
        rig.rotation_euler.z = rad(-30)
        head.rotation_euler = (rad(5*cos(a)), rad(5+3*sin(a)), rad(7*sin(a)))
        for pupil in eyes:
            pupil.scale.z = max(.075, min(1, abs(t-.694)*30))
        # A short glance followed by a head cock, rather than a pendulum loop.
        if job == 'wave':
            glance = (max(0, sin(a))**2)
            head.rotation_euler.z = rad(-32*glance+6*sin(2*a))
            head.rotation_euler.x = rad(12*sin(a))
            head.rotation_euler.y = rad(2-16*max(0,-sin(a))**3)
            jaw.rotation_euler.y = rad(25*max(0,-sin(a))**4)
            wings[0].rotation_euler.x = rad(-8*glance)
        if job == 'sleep':
            # Settle onto folded legs. The shoulders lift before the head on each breath.
            breath = .5-.5*cos(a)
            torso.location.z = .61+.065*breath
            torso.rotation_euler.y = rad(5-2*breath)
            head.location = (.54, -.07, .33+.035*sin(a-.8))
            head.rotation_euler = (rad(-5),rad(33+4*cos(a-.5)),rad(-13))
            for leg in feet:
                leg.scale.z = .58
            for pupil in eyes:
                pupil.scale.z = .22
                pupil.scale.x = 1.65
        if job == 'listen':
            beat = .5-.5*cos(2*a)
            torso.location.z = 1.07-.095*beat
            torso.rotation_euler.y = rad(4*beat)
            head.rotation_euler = (rad(8*sin(a)), rad(3+12*sin(2*a-.9)), rad(13*sin(a)))
            for side, leg, wing in zip((-1,1), feet, wings):
                tap = max(0, side*sin(a))**4
                leg.location.z = .055+.115*tap
                leg.rotation_euler.y = rad(-13*tap)
                wing.rotation_euler.z = rad(-side*(6+12*beat))
        if job == 'cheer':
            # A quick skip, a bigger leap, then settle and chirp before repeating.
            skip = max(0, 1-((t-.225)/.105)**2)
            leap = max(0, 1-((t-.52)/.15)**2)
            lift = .32*skip+.65*leap
            dip = sum(max(0, 1-((t-center)/.075)**2) for center in (.08,.35,.71))
            rig.location.z = lift
            torso.location.z = 1.07-.195*dip
            torso.rotation_euler.y = rad(8*dip-7*lift)
            head.rotation_euler = (rad(8*sin(a)), rad(7*dip-10*lift), rad(-17*cos(a)))
            hat.rotation_euler.y = rad(-12+7*sin(3*a))
            jaw.rotation_euler.y = rad(27*(leap+max(0, 1-((t-.86)/.067)**2)))
            for side, wing, leg in zip((-1,1), wings, feet):
                wing.rotation_euler.z = rad(-side*(7+62*lift))
                wing.rotation_euler.y = rad(46*lift)
                leg.rotation_euler.y = rad((17+side*26)*lift)
        if airborne:
            rig.rotation_euler.z = rad(-32)
            rig.location.z = .26+.094*cos(a)
            torso.rotation_euler.y = rad(5+2*sin(a))
            head.location = (.76, 0, .34)
            head.rotation_euler = (0,rad(26+3*sin(a)),0)
            for i,(elbow,wrist),leg in zip((-1,1),wings,feet):
                elbow.rotation_euler.x = rad(i*(9+40*sin(a)))
                wrist.rotation_euler.x = rad(-i*(11+23*cos(a)))
                leg.location = (-1.021,.143*i,1.0)
                leg.rotation_euler.y = rad(106)
            if job == 'deliver':
                jaw.rotation_euler.y = rad(12)
                letter.rotation_euler = (0,rad(-17+6*sin(a))-head.rotation_euler.y-torso.rotation_euler.y,rad(24))
        if job == 'press':
            # The board carries the ankles. Only separate them during free flight.
            crouch = ease(.04, .18, t) - ease(.18, .25, t)
            flight = (t-.25)/.3125
            jump = max(0, 4*flight*(1-flight))
            impact = 1-(1-min(1, max(0, (t-.5625)/.105)))**2
            rebound = ease(.6675, .81, t) - ease(.81, .94, t)
            squash = .14*crouch + .53*(impact-ease(.6675, .81, t)) - .065*rebound
            box.scale = (1+.23*squash, 1+.17*squash, 1-squash)
            rig.location.z = .71*box.scale.z+.435*jump

            # The head follows the landing a few frames behind the feet.
            dip = ease(.555, .665, t) - ease(.665, .815, t)
            nod = ease(.56, .69, t) - ease(.69, .85, t)
            lift = ease(.17, .34, t) - ease(.34, .55, t)
            spread = ease(.155, .315, t) - ease(.39, .71, t)
            torso.location.z = 1.07-.17*crouch-.16*dip+.035*rebound
            torso.rotation_euler.y = rad(7*crouch+6*dip-4*lift)
            head.rotation_euler.y = rad(10*crouch+14*nod-10*lift-3*rebound)
            for i,wing,leg in zip((-1,1),wings,feet):
                wing.rotation_euler.z = rad(-i*(5+36*spread))
                wing.rotation_euler.y = rad(19*lift-5*dip)
                leg.rotation_euler.y = rad(13*jump)
                leg.location.z = .055+.065*jump
        if job in ['snip','scan']:
            head.rotation_euler = (rad(4*sin(a)),rad(13+5*sin(a)),rad(5*cos(a)))
            torso.rotation_euler.y = rad(2*sin(a))
            jaw.rotation_euler.y = rad(13)
            if job == 'snip':
                grip.rotation_euler.y = rad(12+6*cos(a))
                for i,blade in zip((-1,1),blades):
                    blade.rotation_euler.y = rad(i*(9+11*cos(2*a)))
            else:
                grip.rotation_euler.y = rad(16+21*sin(a))
        if job == 'shine':
            torso.location.z = .804
            torso.rotation_euler.y = rad(34)
            head.rotation_euler = (0,rad(33),rad(18*sin(2*a)))
            grip.rotation_euler.y = rad(-67)
            jaw.rotation_euler.y = rad(9)
    return origin, pose


jobs = sys.argv[sys.argv.index('--')+1:]
preview = 'test' in jobs
if preview:
    jobs.remove('test')
for job in jobs:
    origin, pose = build(job)
    wide = job in ('snip','scan','shine')
    airborne = job in ('fly', 'deliver')
    height = {'press':4.18, 'fly':4.08, 'deliver':4.08, 'cheer':4.68, 'listen':3.28}.get(job, 3.05)
    width = height*(351/240 if wide else 305/240 if airborne else 279/240 if job in ('wave','sleep','listen') else 1)
    camera.data.ortho_scale = width
    camera.location.x = .43 if wide else .10 if airborne else 0
    camera.location.z = 2.1+height*(.385 if airborne else .44)
    scene.render.resolution_x = round(width*110)
    scene.render.resolution_y = round(height*110)
    if preview:
        pose(0)
        scene.render.filepath = os.path.abspath('.qa/'+job+'/check.png')
        bpy.ops.render.render(write_still=True)
    else:
        pivots = [obj for obj in origin.children_recursive if obj.type=='EMPTY' or obj.name.startswith('Square eye')]
        frames = 64 if job in ('press', 'cheer') else 36
        for frame in range(frames):
            pose(frame/frames)
            for obj in pivots:
                for channel in ('location','rotation_euler','scale'):
                    obj.keyframe_insert(channel,frame=frame)
        scene.frame_start = 0
        scene.frame_end = frames-1
        scene.render.filepath = os.path.abspath('.qa/'+job+'/##')
        bpy.ops.render.render(animation=True)
    for obj in list(origin.children_recursive)+[origin]:
        bpy.data.objects.remove(obj,do_unlink=True)

