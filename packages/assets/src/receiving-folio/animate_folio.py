import bpy,math,os,json
from mathutils import Vector
D=os.path.dirname(__file__);s=bpy.context.scene
c=bpy.data.collections['STUDY · Fold-out inspection folio'];hinge=bpy.data.objects['folio_hinge · operator opens toward front']
def obj(name):return bpy.data.objects[name]
def group(name,children):
 p=bpy.data.objects.new(name,None);c.objects.link(p);p.parent=hinge
 for o in children:
  local=o.matrix_basis.copy();o.parent=p;o.matrix_basis=local
 return p
# Physical handwriting and rules are part of the moving slip, not screen-fixed.
sheet=group('Action · rag slip', [o for o in list(c.objects) if o.name=='Actual clipped role slip' or o.name.startswith('Ink · ') or o.name.startswith('Faded ruled baseline')])
book=group('Action · pocket logbook', [o for o in list(c.objects) if o.name.startswith(('Pocket logbook','Book hinged','Stitched book','Saddle stitch','Book corner','Book embossed'))])
release=group('Action · brass pull and release tag',[o for o in list(c.objects) if o.name.startswith(('Hand-forged release pull','Twine on release pull','Small release tag','Ink release tag'))])
clip=group('Action · spring clip',[obj('Role slip brass spring clip'),obj('Spring loop')])
for part in clip.children:part.location.z+=.0012
# A keeper stamp is a real wooden/brass tool fitted into the top right of the logbook;
# stamping is the actual visual feedback for an intentional Keep gesture.
brass=bpy.data.materials['Oxidized brass'];wood=bpy.data.materials['Burnished dark oak'];ink=bpy.data.materials['Oxide annotation']
stamp=bpy.data.objects.new('Action · keeper stamp',None);c.objects.link(stamp);stamp.parent=hinge;stamp.location=(-.067,-.482,.052)
def mesh_cube(name,loc,dims,mat,p):
 bpy.ops.mesh.primitive_cube_add(size=1,location=loc);o=bpy.context.object
 for cl in list(o.users_collection):o.users_collection[0].objects.unlink(o)
 c.objects.link(o);o.name=name;o.dimensions=dims;bpy.ops.object.transform_apply(location=False,rotation=False,scale=True);o.parent=p;o.data.materials.append(mat)
 m=o.modifiers.new('Worn edge','BEVEL');m.width=.003;m.segments=3
 return o
base=mesh_cube('Keeper stamp bronze foot',(0,0,.002),(.065,.035,.010),brass,stamp)
neck=mesh_cube('Keeper stamp neck',(0,0,.015),(.022,.02,.019),wood,stamp)
bpy.ops.mesh.primitive_uv_sphere_add(segments=20,ring_count=12,location=(0,0,.035));knob=bpy.context.object
for cl in list(knob.users_collection):cl.objects.unlink(knob)
c.objects.link(knob);knob.name='Keeper stamp cedar knob';knob.parent=stamp;knob.scale=(.015,.013,.015);knob.data.materials.append(wood)
for poly in knob.data.polygons:poly.use_smooth=True
# Stamp impression physically attached to the page, revealed only after contact.
text=bpy.data.curves.new('Keeper impression','FONT');text.body='KEPT';text.font=obj('Ink · Platform Engineer').data.font;text.size=.019;text.align_x='CENTER'
seal=bpy.data.objects.new('Keeper applied ink',text);c.objects.link(seal);seal.parent=sheet;seal.location=(.093,-.389,.0294);seal.data.materials.append(ink);seal.visible_shadow=False
# Visible seal outline printed in actual plane.
curve=bpy.data.curves.new('Keeper impression border','CURVE');curve.dimensions='3D';curve.bevel_depth=.0004;sp=curve.splines.new('POLY');sp.points.add(48)
for k,p in enumerate(sp.points):
 a=k*2*math.pi/48;p.co=(.034*math.cos(a),.016*math.sin(a),0,1)
border=bpy.data.objects.new('Keeper impression ring',curve);c.objects.link(border);border.parent=sheet;border.location=(.093,-.382,.0294);border.data.materials.append(ink);border.visible_shadow=False
def key(o,f,pos=None,rot=None,scale=None):
 if pos is not None:o.location=pos;o.keyframe_insert(data_path='location',frame=f)
 if rot is not None:o.rotation_euler=rot;o.keyframe_insert(data_path='rotation_euler',frame=f)
 if scale is not None:o.scale=scale;o.keyframe_insert(data_path='scale',frame=f)
def hide(o,f,v):
 o.hide_render=v;o.keyframe_insert(data_path='hide_render',frame=f)
for o in [seal,border]:
 for f,v in [(100,True),(121,True),(122,False),(149,False),(150,True),(250,True)]:hide(o,f,v)
# Keep: tool lifts, travels above actual lower blank area, contacts paper, retracts, settles.
home=(-.067,-.482,.052)
contact=(.093,-.382,.0325)
for f,pos in [(100,home),(107,(-.067,-.482,.105)),(116,(.093,-.382,.105)),(122,contact),(126,contact),(134,(.093,-.382,.105)),(142,home),(150,home),(250,home)]:key(stamp,f,pos)
# The physical book stays stationary (no fictional logbook transfer); clasp slides slightly
# in acknowledgement, supported stamp leaves an actual ink mark.
for f,z in [(100,0),(120,0),(127,-.001),(140,0),(150,0),(250,0)]:key(book,f,(0,0,z))
# Let go: reset then pull the brass ring forward, release spring clip, draw the actual paper
# and its handwriting into operator space. No claim of actual server action in Blender.
for f,pos in [(100,(0,0,0)),(150,(0,0,0)),(156,(0,-.035,.008)),(164,(0,-.048,.008)),(171,(0,-.048,.008)),(185,(0,0,0)),(200,(0,0,0)),(250,(0,0,0))]:key(release,f,pos)
for f,z,angle in [(100,0,0),(150,0,0),(155,.025,-.45),(178,.025,-.45),(197,.025,-.45),(199,.025,-.45),(200,0,0),(250,0,0)]:key(clip,f,(0,0,z),(angle,0,0))
for f,pos,rot in [(100,(0,0,0),(0,0,0)),(150,(0,0,0),(0,0,0)),(155,(0,0,0),(0,0,0)),(158,(0,0,0),(-.25,0,0)),(160,(0,-.055,0),(-.25,0,0)),(163,(0,-.065,.082),(-.25,0,0)),(167,(0,-.085,.100),(-.12,0,0)),(179,(0,-.200,.130),(-.06,0,0)),(190,(0,-.055,.12),(-.25,0,0)),(195,(0,-.055,0),(-.25,0,0)),(197,(0,0,0),(-.25,0,0)),(199,(0,0,0),(0,0,0)),(250,(0,0,0),(0,0,0))]:
 key(sheet,f,pos,rot)
# Put back: exact authored cradle support and three-stage lift/transfer/lower to seated slot.
moving=obj('haul_slot_2');moving.animation_data_clear()
for f,pos,yaw in [(100,(.06,-.295,.0755),0),(200,(.06,-.295,.0755),0),(210,(.06,-.295,.1755),0),(225,(.218,.169,.1815),-.09),(235,(.218,.169,.0215),-.09),(250,(.218,.169,.0215),-.09)]:key(moving,f,pos,(0,0,yaw))
# Camera physically pulls back as the cradle returns; initially close folio evidence remains readable.
cam=s.camera;closepos=cam.location.copy();closerot=cam.rotation_euler.copy()
wide=Vector((.22,-1.02,1.07));wide_rot=(Vector((0,-.04,.05))-wide).to_track_quat('-Z','Y').to_euler()
for f,pos,rot in [(100,closepos,closerot),(200,closepos,closerot),(211,closepos,closerot),(235,wide,wide_rot),(250,wide,wide_rot)]:key(cam,f,pos,rot)
for f,lens,focus in [(100,38,cam.data.dof.focus_distance),(200,38,cam.data.dof.focus_distance),(212,38,cam.data.dof.focus_distance),(235,28,(wide-Vector((0,-.04,.05))).length),(250,28,(wide-Vector((0,-.04,.05))).length)]:
 cam.data.lens=lens;cam.data.keyframe_insert(data_path='lens',frame=f);cam.data.dof.focus_distance=focus;cam.data.dof.keyframe_insert(data_path='focus_distance',frame=f)
s.frame_start=100;s.frame_end=250;s.render.fps=60;s.frame_set(100)
bpy.ops.wm.save_as_mainfile(filepath=D+'/folio-actions.blend')
# Actual CPU rendered motion-selected frames, not static mockup overlays.
s.cycles.samples=12;s.render.resolution_x=390;s.render.resolution_y=844
for f,label in [(164,'release-pull'),(179,'release-slip')]:
 s.frame_set(f);s.render.filepath=D+'/motion-'+label+'.png';bpy.ops.render.render(write_still=True)
open(D+'/motion-receipt.json','w').write(json.dumps({'camera':'actual 3D close/return', 'source':'folio-actions.blend','frames':{'keep':[100,116,122,140],'release':[150,164,179],'return':[200,217,235]},'scope':'CPU lookdev only; exact real source linked; no runtime or Worker action claim'},indent=2))
