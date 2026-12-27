import bpy, os, math, random
from mathutils import Vector
from math import sin,cos,pi
D=os.path.dirname(__file__); random.seed(63)
s=bpy.context.scene;s.frame_set(44)
# Actual linked source bench and fish retained. Add only a fold-out physical reading board
# connected to the front inspection rest. All geometry below is metre scale.
col=bpy.data.collections.new('STUDY · Fold-out inspection folio');s.collection.children.link(col)
def move(o):
 for c in list(o.users_collection):c.objects.unlink(o)
 col.objects.link(o);return o
def mat(name,c,rough=.6,metal=0):
 m=bpy.data.materials.new(name);m.diffuse_color=(*c,1);m.use_nodes=True
 p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*c,1)
 p.inputs['Roughness'].default_value=rough;p.inputs['Metallic'].default_value=metal;return m
oak=mat('Burnished dark oak',(.092,.037,.017),.56)
oak_edge=mat('Edge grain',(.051,.018,.009),.68)
leather=mat('Dark worn teal leather',(.027,.061,.050),.72)
brass=mat('Oxidized brass',(.28,.143,.038),.48,.53)
iron=mat('Forged latch',(.036,.041,.034),.63,.52)
paper=mat('Cream cotton rag sheet',(.49,.31,.16),.87)
edge=mat('Paper edge',(.39,.265,.135),.9)
ink=mat('Fountain ink',(.009,.016,.011),1)
ink.node_tree.nodes.get('Principled BSDF').inputs['Specular IOR Level'].default_value=0
ink_sienna=mat('Oxide annotation',(.12,.021,.009),1)
ink_sienna.node_tree.nodes.get('Principled BSDF').inputs['Specular IOR Level'].default_value=0
ivory=mat('Incised fills',(.76,.58,.35),.75)
# Procedural physically attached fibres/mineral grain, broad pigment, not pasted concept artwork.
for m,light,dark,scale,stretch in [
 (oak,(.16,.076,.029),(.042,.017,.009),7,(1,27,5)),
 (leather,(.042,.079,.047),(.017,.034,.029),105,(1,1,1)),
 (paper,(.67,.49,.28),(.40,.24,.11),13,(1,1,1)),
 (brass,(.39,.225,.072),(.12,.073,.025),29,(1,1,1))]:
 n=m.node_tree.nodes;l=m.node_tree.links;bs=n.get('Principled BSDF')
 tex=n.new('ShaderNodeTexCoord');v=n.new('ShaderNodeVectorMath');v.operation='MULTIPLY';v.inputs[1].default_value=stretch;l.new(tex.outputs['Generated'],v.inputs[0])
 noise=n.new('ShaderNodeTexNoise');noise.inputs['Scale'].default_value=scale;noise.inputs['Detail'].default_value=3;l.new(v.outputs[0],noise.inputs['Vector'])
 ramp=n.new('ShaderNodeValToRGB');ramp.color_ramp.elements[0].position=.14;ramp.color_ramp.elements[0].color=(*dark,1);ramp.color_ramp.elements[1].position=.86;ramp.color_ramp.elements[1].color=(*light,1)
 l.new(noise.outputs['Fac'],ramp.inputs[0]);l.new(ramp.outputs[0],bs.inputs['Base Color'])
 bump=n.new('ShaderNodeBump');bump.inputs['Strength'].default_value=.14;bump.inputs['Distance'].default_value=.0008;l.new(noise.outputs['Fac'],bump.inputs['Height']);l.new(bump.outputs[0],bs.inputs['Normal'])
def cube(name,pos,dim,ma,bevel=.004,parent=None):
 bpy.ops.mesh.primitive_cube_add(size=1,location=pos);o=move(bpy.context.object);o.name=name;o.dimensions=dim;bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
 o.data.materials.append(ma)
 if bevel:
  b=o.modifiers.new('Hand worn edges','BEVEL');b.width=bevel;b.segments=3
  n=o.modifiers.new('Weighted corner normals','WEIGHTED_NORMAL')
 if parent:o.parent=parent
 return o
def sphere(name,pos,scale,ma,parent=None):
 bpy.ops.mesh.primitive_uv_sphere_add(segments=20,ring_count=12,location=pos);o=move(bpy.context.object);o.name=name;o.scale=scale;o.data.materials.append(ma)
 for p in o.data.polygons:p.use_smooth=True
 if parent:o.parent=parent
 return o
def tube(name,points,r,ma,parent=None):
 c=bpy.data.curves.new(name,'CURVE');c.dimensions='3D';c.bevel_depth=r;c.bevel_resolution=3;sp=c.splines.new('POLY');sp.points.add(len(points)-1)
 for v,p in zip(sp.points,points):v.co=(*p,1)
 o=bpy.data.objects.new(name,c);col.objects.link(o);o.data.materials.append(ma)
 if parent:o.parent=parent
 return o
def font(path):return bpy.data.fonts.load(path)
fonts='/System/Library/Fonts/Supplemental/'
hand=font(fonts+'Bradley Hand Bold.ttf');display=font(fonts+'Georgia.ttf');bold=font(fonts+'Georgia Bold.ttf')
def text(name,body,x,y,size,ma,f=hand,parent=None,z=.015):
 c=bpy.data.curves.new(name,'FONT');c.body=body;c.font=f;c.size=size;c.space_character=1.0;c.align_x='LEFT';c.align_y='BOTTOM_BASELINE';c.extrude=0
 o=bpy.data.objects.new(name,c);col.objects.link(o);o.location=(x,y,z);o.data.materials.append(ma);o.visible_shadow=False
 if parent:o.parent=parent
 return o
# Hinge under front of original supported inspection shelf at y=-.39,z=.06.
# Board opens out toward operator. It is tilted 12 degrees, front edge lower.
hinge=bpy.data.objects.new('folio_hinge · operator opens toward front',None);col.objects.link(hinge);hinge.location=(.06,-.390,.066);hinge.rotation_euler.x=math.radians(12)
# Real hinge straps fixed across old front apron. Fold-out supported by two stays.
for x in [-.135,.255]:
 cube('Fixed brass hinge strap',(x,-.380,.068),(.04,.068,.007),brass,.002)
 tube('Hinge pin',[(x-.03,-.390,.074),(x+.03,-.390,.074)],.006,brass)
 for ox in [-.012,.012]:sphere('Hinge head',(x+ox,-.365,.074),(.0038,.0038,.0017),iron)
 # wood/iron strut runs from existing shelf bracket to outer flap, in actual world
 tube('Fold-out iron stay',[(x,-.34,-.018),(x,-.64,-.060),(x,-.715,-.005)],.007,iron)
cube('Fold-out cedar writing board',(0,-.267,-.008),(.468,.534,.027),oak,.010,hinge)
cube('Rebated raised binding rail',(-.214,-.265,.011),(.031,.512,.019),oak_edge,.006,hinge)
cube('Rebated raised side rail',(.214,-.265,.011),(.031,.512,.019),oak_edge,.006,hinge)
# Actual opened folio rests on foldout. Worn layered leather, stitched spine, rag slip.
cube('Opened folio leather cover',(0,-.228,.011),(.405,.421,.010),leather,.009,hinge)
cube('Bookboard with rag sheet stack',(0,-.228,.018),(.389,.404,.009),edge,.005,hinge)
for i in range(5):cube('Deckled sheet stack',(.001*(i%2),-.228+.0007*i,.022+i*.0006),(.383-.0008*i,.397,.0018),paper,.002,hinge)
# Top paper as an irregular subtly curling sheet; central area exactly planar for ink.
W,H=.379,.395; cx,cy=0,-.228; nx,ny=28,25;verts=[];faces=[]
for j in range(ny+1):
 for i in range(nx+1):
  u=i/nx;v=j/ny
  x=cx+(u-.5)*W;y=cy+(v-.5)*H
  b=min(u,v,1-u,1-v);ed=max(0,1-b/.045)
  x+=ed*.0017*sin(i*2.1+j*1.9);y+=ed*.0023*sin(i*1.4-j*2.9)
  z=.029+ed*.00065*sin(i*.5+j*.6)+.0011*max(0,(u+v-1.9)/.1)**2
  verts.append((x,y,z))
for j in range(ny):
 for i in range(nx):
  k=j*(nx+1)+i;faces.append((k,k+1,k+nx+2,k+nx+1))
mesh=bpy.data.meshes.new('Cotton rag torn edges');mesh.from_pydata(verts,[],faces);mesh.update()
o=bpy.data.objects.new('Actual clipped role slip',mesh);col.objects.link(o);o.parent=hinge;o.data.materials.append(paper)
for f in mesh.polygons:f.use_smooth=True
sol=o.modifiers.new('Paper millimetre','SOLIDIFY');sol.thickness=.0007
# Rag sheet darkened by salt/hand oils at the irregular perimeter, centre kept legible.
m=paper.copy();m.name='Inspection paper · edge-touched rag';o.data.materials.clear();o.data.materials.append(m);n=m.node_tree.nodes;l=m.node_tree.links;bs=n.get('Principled BSDF');src=bs.inputs['Base Color'].links[0].from_socket
tc=n.new('ShaderNodeTexCoord');sep=n.new('ShaderNodeSeparateXYZ');l.new(tc.outputs['Generated'],sep.inputs[0])
def edge_distance(inp):
 inv=n.new('ShaderNodeMath');inv.operation='SUBTRACT';inv.inputs[0].default_value=1;l.new(inp,inv.inputs[1])
 mn=n.new('ShaderNodeMath');mn.operation='MINIMUM';l.new(inp,mn.inputs[0]);l.new(inv.outputs[0],mn.inputs[1]);return mn.outputs[0]
mn=n.new('ShaderNodeMath');mn.operation='MINIMUM';l.new(edge_distance(sep.outputs['X']),mn.inputs[0]);l.new(edge_distance(sep.outputs['Y']),mn.inputs[1])
noise=n.new('ShaderNodeTexNoise');noise.inputs['Scale'].default_value=14;noise.inputs['Detail'].default_value=3;l.new(tc.outputs['Generated'],noise.inputs['Vector'])
mul=n.new('ShaderNodeMath');mul.operation='MULTIPLY';l.new(noise.outputs['Fac'],mul.inputs[0]);mul.inputs[1].default_value=.08
diff=n.new('ShaderNodeMath');diff.operation='SUBTRACT';l.new(mn.outputs[0],diff.inputs[0]);l.new(mul.outputs[0],diff.inputs[1])
ramp=n.new('ShaderNodeMapRange');ramp.inputs['From Min'].default_value=-.035;ramp.inputs['From Max'].default_value=.021;ramp.inputs['To Min'].default_value=.46;ramp.inputs['To Max'].default_value=0;l.new(diff.outputs[0],ramp.inputs['Value'])
mix=n.new('ShaderNodeMixRGB');mix.blend_type='MIX';l.new(ramp.outputs[0],mix.inputs[0]);l.new(src,mix.inputs[1]);mix.inputs[2].default_value=(.22,.105,.04,1);l.new(mix.outputs[0],bs.inputs['Base Color'])
# Brass sprung clip above slip and ink rulings aligned to actual text baseline.
cube('Role slip brass spring clip',(0,-.030,.035),(.105,.021,.012),brass,.004,hinge)
tube('Spring loop',[(-.032,-.027+i*.001,.043+.01*sin(i*pi/20)) for i in range(21)],.002,brass,hinge)
x=-.168
def line(y,body,ma=ink,size=.022,f=hand):
 return text('Ink · '+body,body,x,y,size,ma,f,hinge,.02935)
# Exact synthetic A/B fixture evidence, paraphrased only where unambiguous; no invented claim.
line(-.068,'Platform Engineer',ink,.032,bold)
line(-.101,'Fixture Lighthouse',ink,.029,display)
# Rule supports baseline, not arbitrary grid; each snippet compact.
for y in [-.152,-.199,-.246,-.293,-.340]:
 tube('Faded ruled baseline',[(-.173,y-.003,.0298),(.173,y-.003,.0298)],.00026,edge,hinge)
line(-.152,'Ran Kubernetes clusters',ink,.035)
line(-.199,'for a test fleet.',ink,.035)
line(-.246,'They ask for Kubernetes.',ink,.035)
line(-.293,'Go? No supporting fact.',ink_sienna,.035)
line(-.340,'Lead with cluster work.',ink,.034)
# Functional distinct book-clamp and release hook, not generic on-screen buttons:
# Keep = leather-backed writing tab, Let go = withdraw clipped brass release tag.
# Explicit labels make intended action legible; accessibility will expose same names.
# A small bound logbook docks into the writing surface. Its thumb catch is Keep.
cube('Pocket logbook leather cover',(-.108,-.474,.023),(.166,.077,.017),leather,.008,hinge)
cube('Pocket logbook cut paper',(-.108,-.473,.031),(.154,.063,.006),edge,.003,hinge)
cube('Book hinged leather lid',(-.110,-.475,.036),(.160,.071,.008),leather,.004,hinge)
tube('Stitched book spine',[(-.187,-.511,.042),(-.187,-.440,.042)],.0015,ivory,hinge)
for j in range(6):
 tube('Saddle stitch',[(-.187,-.449-j*.010,.042),(-.177,-.457-j*.010,.042)],.0009,ivory,hinge)
cube('Book corner brass clasp',(-.035,-.474,.042),(.030,.049,.009),brass,.003,hinge)
text('Book embossed keep','Keep',-.155,-.485,.034,ivory,bold,hinge,.041)
# Let go is a spring release ring on a shaped iron slide, with a small clipped rag tag.
cube('Release slide mount',(.121,-.472,.023),(.132,.05,.011),iron,.014,hinge)
tube('Hand-forged release pull',[(.153+.022*cos(q*2*pi/40),-.469+.018*sin(q*2*pi/40),.041)for q in range(41)],.005,brass,hinge)
tube('Twine on release pull',[(.130,-.476,.042),(.11,-.489,.039),(.091,-.483,.038)],.0017,brass,hinge)
cube('Small release tag',(.049,-.478,.032),(.120,.045,.004),paper,.005,hinge)
text('Ink release tag','Let go',-.002,-.487,.034,ink,hand,hinge,.035)
# Existing cradle pull stays recognizable; small engraved physical plate on existing front lip,
# reachable as a distinct action and not a detached overlay.
cube('Put-back brass instruction plate',(.06,-.395,.099),(.155,.032,.006),brass,.004)
text('Engraved return','Put back',.001,-.404,.024,ink,bold,None,.103)
# State camera: close physical frame, no floor; selected fish at top and enlarged role slip central.
cam=s.camera;cam.location=(.06,-1.06,.930);target=Vector((.06,-.532,.035))
cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.sensor_fit='VERTICAL';cam.data.sensor_height=36;cam.data.lens=38
cam.data.dof.use_dof=True;cam.data.dof.focus_distance=(cam.location-Vector((.06,-.54,.045))).length;cam.data.dof.aperture_fstop=3.5
# Bring light into cool-warm balance at actual foldout without an artificial overexposed note.
def area(name,loc,target,color,power,size):
 bpy.ops.object.light_add(type='AREA',location=loc);o=move(bpy.context.object);o.name=name;o.data.energy=power;o.data.color=color;o.data.shape='DISK';o.data.size=size
 o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
area('Lantern bounce follows writing board',(-.47,-.47,.68),(.06,-.53,.03),(1,.59,.27),7,.43)
area('Localized lantern edge on selected fish',(-.28,-.53,.34),(.06,-.295,.13),(1,.69,.40),4,.19)
area('Soft dusk reflection from window',(.45,-.03,.80),(.06,-.44,.04),(.28,.50,.90),5,.7)
s.render.resolution_x=780;s.render.resolution_y=1688;s.render.resolution_percentage=100
s.cycles.samples=24;s.cycles.device='CPU';s.render.threads=5
s.view_settings.look='AgX - Medium High Contrast';s.view_settings.exposure=-.55
s.render.filepath=D+'/folio-portrait.png'
bpy.ops.wm.save_as_mainfile(filepath=D+'/folio-inspection.blend')
bpy.ops.render.render(write_still=True)
