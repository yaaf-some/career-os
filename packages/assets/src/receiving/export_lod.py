import bpy, os, json, struct, zlib, math, numpy as np
from mathutils import Vector
D=os.path.dirname(bpy.data.filepath)
# This reads only our own original no-filter PNG, never the reference plates.
def decode_png(path):
 blob=open(path,'rb').read();off=8;data=b''
 while off<len(blob):
  n=struct.unpack('>I',blob[off:off+4])[0];k=blob[off+4:off+8];v=blob[off+8:off+8+n];off+=12+n
  if k==b'IHDR':w,h,depth,kind,*_=struct.unpack('>IIBBBBB',v);assert depth==8 and kind==2
  if k==b'IDAT':data+=v
 raw=np.frombuffer(zlib.decompress(data),np.uint8).reshape(h,w*3+1);assert np.all(raw[:,0]==0)
 return raw[:,1:].reshape(h,w,3)
def write_png(path,rgb):
 h,w,_=rgb.shape
 def chunk(k,v):return struct.pack('>I',len(v))+k+v+struct.pack('>I',zlib.crc32(k+v)&0xffffffff)
 raw=b''.join(b'\0'+row.tobytes() for row in rgb.astype(np.uint8))
 open(path,'wb').write(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw,9))+chunk(b'IEND',b''))
rng=np.random.default_rng(492)
atlas=np.zeros((1024,1024,3),np.uint8);atlas[:512]=decode_png(D+'/fish-pigment.png')
# One shared pigment sheet. Lower half contains independently painted LOD wood, cloth and material swatches.
palette=[
 ((44,22,12),(126,75,45)), ((31,15,8),(100,51,25)), ((24,35,26),(73,87,54)),
 ((101,64,31),(149,107,61)), ((62,41,24),(121,81,44)), ((150,120,78),(215,186,132)),
 ((27,44,36),(61,57,39)), ((54,84,88),(99,133,140)),
 ((123,78,38),(153,109,58)), ((14,21,20),(26,30,26)), ((19,39,34),(44,48,31)),
 ((76,63,39),(116,83,49)), ((143,149,128),(190,194,162)), ((28,25,18),(89,62,39)),
 ((17,38,39),(48,77,68)), ((130,121,101),(175,156,128))]
x,y=np.meshgrid(np.arange(128),np.arange(256))
for k,(lo,hi) in enumerate(palette):
 if k in [0,1,13,14]:
  noise=.5+.20*np.sin(y*.13+np.sin(x*.039)*2)+.12*np.sin(y*.64+.3*np.sin(x*.1))+.08*np.sin(y*1.68+x*.03)
 elif k==2:
  noise=.44+.12*np.sin(x*2.15)*np.sin(y*1.87)+.15*np.sin(x*.05+y*.03)
 else:noise=.5+.12*np.sin(x*.09+y*.12)
 noise=np.clip(noise+rng.normal(0,.045,(256,128)),0,1)
 arr=np.array(lo)+(np.array(hi)-np.array(lo))*noise[:,:,None]
 row=1-k//8;col=k%8
 atlas[512+row*256:512+(row+1)*256,col*128:(col+1)*128]=np.clip(arr,0,255)
write_png(D+'/game-atlas.png',atlas)
def material_tile(n):
 for key,i in [('flag',15),('honey oak',0),('salt-worn rail',1),('sailcloth',2),('brass',3),('hemp',4),('paper',5),('ruled ink',6),('Meltwater',7),('iris',8),('dark eye',9),('crease',10),('jaw',11),('Eye reflection',12),('deck',13),('teal',14)]:
  if key.lower() in n.lower():return i
 return 15

s=bpy.context.scene;s.frame_set(1)
dg=bpy.context.evaluated_depsgraph_get();out={}
for inst in dg.object_instances:
 if inst.object.type!='MESH' or not inst.parent:continue
 p=inst.parent.name
 if p=='bench static linked':category='haul_bench'
 elif p=='haul cradle 1':category='haul_cradle'
 elif p.startswith('dock_fish_'):
  slot=int(p[-1]);category=f'haul_grade_{[60,70,80,90][slot-1]}'
 else:continue
 obj=inst.object
 m=obj.to_mesh()
 if not m:continue
 m.calc_loop_triangles()
 transform=inst.parent.matrix_world.inverted() @ inst.matrix_world
 normalmat=transform.inverted().transposed().to_3x3()
 bounds=[list(v.co) for v in m.vertices]
 minv=[min(v[k] for v in bounds) for k in range(3)]
 maxv=[max(v[k] for v in bounds) for k in range(3)]
 o=out.setdefault(category,{'v':[],'f':[],'uv':[],'n':[]})
 uv=m.uv_layers.active
 for tri in m.loop_triangles:
  material=m.materials[tri.material_index] if tri.material_index<len(m.materials) else None
  name=material.name if material else 'neutral'
  base=len(o['v']);o['f'].append((base,base+1,base+2))
  for li,vi in zip(tri.loops,tri.vertices):
   p0=m.vertices[vi].co
   o['v'].append(tuple(transform @ p0))
   normal=(normalmat @ m.corner_normals[li].vector).normalized()
   o['n'].append(tuple(normal))
   if 'Fish · hand-layered pigment' in name and uv:
    u,v=uv.data[li].uv;o['uv'].append((u,.5+.5*v))
   else:
    k=material_tile(name)
    # dominant face plane, aligned grain; actual source coords, not screen-space.
    axis=max(range(3),key=lambda i:abs(tri.normal[i]))
    axes=[i for i in range(3) if i!=axis]
    if maxv[axes[1]]-minv[axes[1]]>maxv[axes[0]]-minv[axes[0]]:axes.reverse()
    u=(p0[axes[0]]-minv[axes[0]])/max(maxv[axes[0]]-minv[axes[0]],1e-8)
    v=(p0[axes[1]]-minv[axes[1]])/max(maxv[axes[1]]-minv[axes[1]],1e-8)
    o['uv'].append(((k%8+.02+.96*u)/8, (k//8+.012+.976*v)/4))
 obj.to_mesh_clear()
# build new neutral meshes, preserve smooth source normals and all UV seams
col=bpy.data.collections.new('GAME · calibrated neutral mesh export')
bpy.context.scene.collection.children.link(col)
mat=bpy.data.materials.new('WaterLine · one shared painted atlas');mat.use_nodes=True
n=mat.node_tree.nodes;tex=n.new('ShaderNodeTexImage');tex.image=bpy.data.images.load(D+'/game-atlas.png');tex.image.colorspace_settings.name='sRGB'
p=n.get('Principled BSDF');mat.node_tree.links.new(tex.outputs['Color'],p.inputs['Base Color']);p.inputs['Roughness'].default_value=.58
bpy.ops.object.select_all(action='DESELECT')
report=[]
for name,o in out.items():
 m=bpy.data.meshes.new(name);m.from_pydata(o['v'],[],o['f']);m.update()
 layer=m.uv_layers.new(name='Atlas')
 for poly in m.polygons:
  poly.use_smooth=True
  for li in poly.loop_indices:layer.data[li].uv=o['uv'][m.loops[li].vertex_index]
 m.normals_split_custom_set(o['n'])
 obj=bpy.data.objects.new(name,m);col.objects.link(obj);m.materials.append(mat);obj.select_set(True)
 coords=o['v'];report.append({'name':name,'triangles':len(o['f']),'bounds':[[min(v[k] for v in coords),max(v[k] for v in coords)] for k in range(3)]})
bpy.ops.export_scene.gltf(filepath=D+'/receiving-raw.glb',export_format='GLB',use_selection=True,export_texcoords=True,export_normals=True,export_animations=False,export_yup=True)
open(D+'/export-report.json','w').write(json.dumps({'triangles':sum(r['triangles'] for r in report),'meshes':report},indent=2))
print('RECEIVING EXPORT',report)
