import bpy,os,json,struct,zlib,numpy as np,math
D=os.path.dirname(__file__);s=bpy.context.scene;s.frame_set(100)
c=bpy.data.collections['STUDY · Fold-out inspection folio'];dg=bpy.context.evaluated_depsgraph_get()
# Original physical material swatches, one atlas. No copyrighted image or pasted concept pixels.
rng=np.random.default_rng(438);W=1024;atlas=np.zeros((W,W,3),np.uint8)
pal=[((31,15,7),(112,60,29)),((20,10,6),(69,30,12)),((24,39,31),(56,84,61)),((88,59,29),(177,135,73)),((24,28,24),(63,66,55)),((165,132,84),(224,194,145)),((96,60,26),(163,117,61)),((121,99,61),(220,184,117)),((168,137,98),(235,220,190))]
x,y=np.meshgrid(np.arange(256),np.arange(256))
for k,(lo,hi) in enumerate(pal):
 v=.5+.12*np.sin(y*.16+x*.011)+.07*np.sin(y*.66+np.sin(x*.045)*1.8)+rng.normal(0,.035,(256,256))
 if k in (2,4):v=.5+rng.normal(0,.07,(256,256))
 if k==3:
  # oxidized brass has irregular mineral mottling, not repeating timber grain
  v=.52+.14*np.sin(x*.041+y*.019+np.sin(y*.055)*1.6)*np.cos(y*.042-x*.013)+.09*np.sin(x*.073-y*.065)+rng.normal(0,.028,(256,256))
 if k in (5,6,7):
  # rag tag and cut paper: fine directional fibres over diffuse pigment, no wood stripes
  v=.59+.08*np.sin(x*.036+y*.029)*np.cos(y*.021-x*.041)+.03*np.sin(x*.57+y*.13)+rng.normal(0,.022,(256,256))

 if k==8:
  d=np.minimum.reduce([x/255,y/255,1-x/255,1-y/255]);edge=.045+.018*np.sin(x*.07+y*.093)+.011*np.cos(x*.137-y*.065);v=.82+.10*np.sin(x*.024+y*.04)*np.cos(x*.037-y*.023)-.50*np.clip((edge-d)/np.maximum(.018,edge),0,1)+.025*np.sin(x*.78+y*.23)+rng.normal(0,.018,(256,256))
 v=np.clip(v,0,1);a=np.array(lo)+(np.array(hi)-np.array(lo))*v[:,:,None];row=3-k//4;col=k%4;atlas[row*256:(row+1)*256,col*256:(col+1)*256]=np.clip(a,0,255)
def png(path,rgb):
 h,w,_=rgb.shape
 def chunk(k,v):return struct.pack('>I',len(v))+k+v+struct.pack('>I',zlib.crc32(k+v)&0xffffffff)
 raw=b''.join(b'\0'+row.tobytes()for row in rgb.astype(np.uint8));open(path,'wb').write(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw,9))+chunk(b'IEND',b''))
png(D+'/folio-atlas.png',atlas)
def tile(name):
 for k,key in enumerate(['Burnished dark oak','Edge grain','Dark worn teal leather','Oxidized brass','Forged latch','Cream cotton rag sheet','Paper edge','Incised fills','Inspection paper']):
  if key in name:return k
 # ink rules and brass accents; keep actual physical ink geometry only faint rules, dynamic role text UI separate.
 return 5
def ancestor(o):
 p=o.parent
 while p:
  if p.name.startswith('Action · '):return p.name
  p=p.parent
 return ''
names={'Action · rag slip':'folio_paper','Action · pocket logbook':'folio_keep','Action · brass pull and release tag':'folio_release','Action · spring clip':'folio_clip','Action · keeper stamp':'folio_stamp'}
out={}
for o in list(c.objects):
 if o.type not in ('MESH','CURVE') or o.hide_render or o.name.startswith(('Faded ruled baseline','Keeper impression')):continue
 cat=names.get(ancestor(o),'folio_body')
 if o.name=='Put-back brass instruction plate':cat='folio_return'
 ev=o.evaluated_get(dg);m=ev.to_mesh();m.calc_loop_triangles();w=ev.matrix_world;normal=w.inverted().transposed().to_3x3()
 v=[tuple(w@q.co)for q in m.vertices];mi=[min(q[j]for q in v)for j in range(3)];ma=[max(q[j]for q in v)for j in range(3)]
 d=out.setdefault(cat,{'v':[],'f':[],'uv':[],'n':[]})
 for t in m.loop_triangles:
  material=m.materials[t.material_index]if t.material_index<len(m.materials)else None
  k=tile(material.name if material else '')
  base=len(d['v']);d['f'].append((base,base+1,base+2))
  nd=normal@t.normal;axis=max(range(3),key=lambda j:abs(nd[j]));axes=[j for j in range(3)if j!=axis]
  if o.name=='Actual clipped role slip':axes=[0,1];k=8
  for vi,li in zip(t.vertices,t.loops):
   p=v[vi];d['v'].append(p);d['n'].append(tuple((normal@m.corner_normals[li].vector).normalized()))
   u=(p[axes[0]]-mi[axes[0]])/max(ma[axes[0]]-mi[axes[0]],1e-7);vv=(p[axes[1]]-mi[axes[1]])/max(ma[axes[1]]-mi[axes[1]],1e-7)
   d['uv'].append(((k%4+.012+.976*u)/4,(k//4+.012+.976*vv)/4))
 ev.to_mesh_clear()
# Actual source positions retained in new export objects; glTF exporter performs Y-up conversion.
for o in bpy.context.selected_objects:o.select_set(False)
col=bpy.data.collections.new('GAME · folio LOD donor');s.collection.children.link(col)
mat=bpy.data.materials.new('Folio · original painted atlas');mat.use_nodes=True
im=bpy.data.images.load(D+'/folio-atlas.png');im.pack();node=mat.node_tree.nodes.new('ShaderNodeTexImage');node.image=im;mat.node_tree.links.new(node.outputs['Color'],mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'])
report={}
for name,d in out.items():
 mesh=bpy.data.meshes.new(name);mesh.from_pydata(d['v'],[],d['f']);mesh.update()
 ob=bpy.data.objects.new(name,mesh);col.objects.link(ob);ob.data.materials.append(mat)
 uv=mesh.uv_layers.new(name='UVMap')
 for p in mesh.polygons:
  p.use_smooth=True
  for l in p.loop_indices:uv.data[l].uv=d['uv'][mesh.loops[l].vertex_index]
 mesh.normals_split_custom_set_from_vertices(d['n']);ob.select_set(True)
 report[name]={'triangles':len(d['f']),'bounds':[[min(q[j]for q in d['v']),max(q[j]for q in d['v'])]for j in range(3)]}
bpy.ops.export_scene.gltf(filepath=D+'/folio-raw.glb',export_format='GLB',use_selection=True,export_apply=True,export_animations=False,export_yup=True)
# Paper corners and actual tactile controls; projected content inset edges, perspective homography.
hinge=bpy.data.objects['folio_hinge · operator opens toward front'];hm=hinge.matrix_world
def game(v):return [v.x,v.z,-v.y]
anchors={'paperCorners':[game(hm@__import__('mathutils').Vector((x,y,.0295))) for x,y in [(-.165,-.056),(.165,-.056),(.165,-.404),(-.165,-.404)]],
'keep':game(hm@__import__('mathutils').Vector((-.108,-.474,.041))),
'release':game(hm@__import__('mathutils').Vector((.121,-.472,.045))),
'return':game(__import__('mathutils').Vector((.06,-.401,.104))),
'stampContact':game(hm@__import__('mathutils').Vector((.093,-.382,.0325))),
'stampHome':game(hm@__import__('mathutils').Vector((-.067,-.482,.052)))}
open(D+'/folio-export.json','w').write(json.dumps({'meshes':report,'anchors':anchors},indent=2))
print('FOLIO',json.dumps({'meshes':report,'anchors':anchors}))
