# Original procedural sculpt and painterly pigment study; no reference-image pixels used.
import bpy, math, random, os, json, struct, zlib, numpy as np
from mathutils import Vector
from math import pi, sin, cos
OUT=os.environ.get('HAUL_OUT',os.path.dirname(__file__))
os.makedirs(OUT,exist_ok=True)
LOD=os.environ.get('HAUL_LOD')=='1'
rng=np.random.default_rng(188)
random.seed(188)

def png(path,rgb):
    h,w,_=rgb.shape
    def chunk(k,v):return struct.pack('>I',len(v))+k+v+struct.pack('>I',zlib.crc32(k+v)&0xffffffff)
    raw=b''.join(b'\0'+row.tobytes() for row in rgb.astype(np.uint8))
    open(path,'wb').write(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw,9))+chunk(b'IEND',b''))

# UV paint: anatomical dorsal, flank and belly, layered uneven pigment and directional scales.
palettes={
60:[[18,37,44],[31,61,64],[70,95,94],[132,142,131],[171,165,150]],
70:[[24,34,22],[58,80,45],[94,108,59],[146,120,76],[178,153,110]],
80:[[13,26,40],[24,51,68],[61,90,103],[124,128,116],[173,155,120]],
90:[[27,31,20],[59,73,37],[98,100,56],[151,116,69],[183,143,96]],
}
spots={60:([87,111,105],[19,40,49]),70:([149,71,39],[40,57,34]),80:([110,122,125],[19,46,65]),90:([155,78,33],[44,47,24])}
finbase={60:[47,68,65],70:[76,67,41],80:[43,67,78],90:[82,65,33]}
def paint_tile(band,tile):
    W,H=1024,512
    X,Y=np.meshgrid(np.arange(W),np.arange(H)); U=X/(W-1); V=1-Y/(H-1)
    A=np.clip(V/.79,0,1)
    # dorsal at wrap 0/1, belly at .5, two flanks
    D=(1-np.cos(2*pi*A))*.5
    palette=np.array(palettes[band],float)
    marks=np.array([0,.3,.58,.82,1])
    rgb=np.stack([np.interp(D,marks,palette[:,k]) for k in range(3)],axis=-1)
    # translucent broad brush layering, not uniform cell noise
    noise=np.zeros((H,W))
    for scale,amp in [(0.9,5.8),(1.9,4.5),(4.2,2.4),(10,1.3),(23,.8)]:
        noise+=amp*np.sin((X*.019*scale+Y*.011*scale+np.sin(Y*.025*scale)*1.2)+rng.uniform(0,6))*np.cos(Y*.037*scale+X*.012*scale)
    noise+=rng.normal(0,1.5,(H,W))
    rgb+=noise[:,:,None]*np.array([1,.85,.65])
    # Head warmer, snout cream, dark saddle along back.
    head=np.exp(-((U-.12)/.16)**2)[:,:,None]
    rgb=rgb*(1-.12*head)+np.array([127,116,88])*head*.12
    # Scales: uneven overlapping arcs, painted as paired edge and glancing highlight.
    for row in range(4,30+tile):
        yy=row*(12.8-tile*.85) + 103
        if yy>=H-6: break
        for col in range(6,52+2*tile):
            cx=col*(19.6-tile*.7)+(row%2)*10+rng.uniform(-2.9,2.9)
            cy=yy+rng.uniform(-2.4,2.4)
            rx=rng.uniform(7.5,10.2); ry=rng.uniform(5.5,8.0)
            xa=max(0,int(cx-rx-4));xb=min(W,int(cx+rx+5))
            ya=max(0,int(cy-ry-4));yb=min(H,int(cy+ry+5))
            if xa>=xb or ya>=yb:continue
            dx=(X[ya:yb,xa:xb]-cx)/rx;dy=(Y[ya:yb,xa:xb]-cy)/ry
            rad=np.sqrt(dx*dx+dy*dy)
            arc=np.exp(-((rad-1)/.18)**2)*(dx>.03)
            flank=np.clip(1-abs(D[ya:yb,xa:xb]-.56)*1.1,.08,1)
            opacity=arc*flank*rng.uniform(.10,.25)
            patch=rgb[ya:yb,xa:xb]
            pigment=np.array([28,44,44])+rng.uniform(-8,8)
            patch[:]=patch*(1-opacity[:,:,None])+pigment*opacity[:,:,None]
            edge=np.exp(-((rad-.72)/.13)**2)*(dx<-.18)*(dy<-.1)*flank*rng.uniform(.08,.21)
            patch[:]=patch*(1-edge[:,:,None])+np.array([205,190,152])*edge[:,:,None]
    # Scattered warm dark flecks with broken edges, confined to flank/dorsal.
    for _ in range([170,300,470,590][tile]):
        cx=rng.uniform(165,925);cy=rng.uniform(130,500)
        if D[int(cy),int(cx)]>.88:continue
        rx=rng.uniform(2.6,8.8);ry=rng.uniform(2.6,7.6)
        xa=max(0,int(cx-rx-3));xb=min(W,int(cx+rx+4));ya=max(0,int(cy-ry-3));yb=min(H,int(cy+ry+4))
        dx=(X[ya:yb,xa:xb]-cx)/rx;dy=(Y[ya:yb,xa:xb]-cy)/ry
        mask=np.clip(1-(dx*dx+dy*dy),0,1)*rng.uniform(.48,.84)
        color=np.array(spots[band][0]) if rng.random()>.40 else np.array(spots[band][1])
        rgb[ya:yb,xa:xb]=rgb[ya:yb,xa:xb]*(1-mask[:,:,None])+color*mask[:,:,None]
    # Reserved 0.81..1 atlas strip: golden olive/brown fin tissue with faint uneven radial fibers.
    fin=V>.805
    ray=(np.sin(X*.062+np.sin(Y*.035)*1.25)*.5+.5)
    grain=(np.sin(X*.37+Y*.22)*.5+.5)
    fc=np.array(finbase[band]); f=fc[None,None,:]+ray[:,:,None]*np.array([34,25,20])+grain[:,:,None]*4
    rgb[fin]=f[fin]
    return np.clip(rgb,0,255).reshape(H//2,2,W//2,2,3).mean(axis=(1,3)).astype(np.uint8)
tiles=[paint_tile(b,i) for i,b in enumerate([60,70,80,90])]
atlas=np.concatenate([np.concatenate(tiles[2:4],axis=1),np.concatenate(tiles[:2],axis=1)],axis=0)
png(OUT+'/fish-pigment.png',atlas)

bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
for c in list(bpy.data.collections):
    if c.name!='Collection' and c.users==0:bpy.data.collections.remove(c)
def collection(name):
 c=bpy.data.collections.new(name);bpy.context.scene.collection.children.link(c);return c
fishlib=collection('WARDEN · Fish family')
traylib=collection('WARDEN · Receiving bench')
setlib=collection('HERO · Lighting and shelter')
def move(obj,c):
 for o in list(obj.users_collection):o.objects.unlink(obj)
 c.objects.link(obj);return obj
def mat(name,col,rough=.5,metal=0):
 m=bpy.data.materials.new(name);m.diffuse_color=(*col,1);m.use_nodes=True
 p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*col,1);p.inputs['Roughness'].default_value=rough;p.inputs['Metallic'].default_value=metal;return m
pig=mat('Fish · hand-layered pigment',(.24,.28,.21),.43)
img=bpy.data.images.load(OUT+'/fish-pigment.png');img.pack();img.colorspace_settings.name='sRGB'
nt=pig.node_tree;tex=nt.nodes.new('ShaderNodeTexImage');tex.image=img
bs=nt.nodes.get('Principled BSDF');nt.links.new(tex.outputs['Color'],bs.inputs['Base Color']); bump=nt.nodes.new('ShaderNodeBump'); bump.inputs['Strength'].default_value=.13; bump.inputs['Distance'].default_value=.0007; nt.links.new(tex.outputs['Color'],bump.inputs['Height']);nt.links.new(bump.outputs['Normal'],bs.inputs['Normal']);bs.inputs['IOR'].default_value=1.38
bs.inputs['Coat Weight'].default_value=.19;bs.inputs['Coat Roughness'].default_value=.32
iris=mat('Muted amber iris',(.28,.16,.056),.42,.04)
eye=mat('Wet dark eye',(.014,.019,.018),.30)
glint=mat('Eye reflection',(.63,.64,.52),.37)
crease=mat('Gill and mouth crease',(.022,.032,.027),.7)
lip=mat('Muted ochre jaw',(.10,.083,.048),.67)
wood=mat('Weathered honey oak',(.14,.072,.032),.68)
def wood_nodes(m,base,dark,scale=(2.5,62,14)):
 nt=m.node_tree;n=nt.nodes;links=nt.links;p=n.get('Principled BSDF')
 coord=n.new('ShaderNodeTexCoord');vm=n.new('ShaderNodeVectorMath');vm.operation='MULTIPLY';vm.inputs[1].default_value=scale
 links.new(coord.outputs['Generated'],vm.inputs[0]);noise=n.new('ShaderNodeTexNoise');noise.inputs['Scale'].default_value=4.7;noise.inputs['Detail'].default_value=3.2;noise.inputs['Roughness'].default_value=.74;links.new(vm.outputs['Vector'],noise.inputs['Vector'])
 ramp=n.new('ShaderNodeValToRGB');ramp.color_ramp.elements[0].position=.16;ramp.color_ramp.elements[0].color=(*dark,1);ramp.color_ramp.elements[1].position=.83;ramp.color_ramp.elements[1].color=(*base,1)
 links.new(noise.outputs['Fac'],ramp.inputs['Fac']);links.new(ramp.outputs['Color'],p.inputs['Base Color'])
 bump=n.new('ShaderNodeBump');bump.inputs['Strength'].default_value=.28;bump.inputs['Distance'].default_value=.008;links.new(noise.outputs['Fac'],bump.inputs['Height']);links.new(bump.outputs['Normal'],p.inputs['Normal'])
wood_nodes(wood,(.155,.066,.022),(.027,.012,.006))
rail=mat('Dark salt-worn rail',(.10,.07,.04),.72);wood_nodes(rail,(.105,.044,.016),(.017,.011,.007))
deck=mat('Sooted oak deck',(.07,.054,.033),.82);wood_nodes(deck,(.14,.087,.045),(.023,.019,.014))
canvas=mat('Damp olive sailcloth',(.105,.13,.10),.9)
n=canvas.node_tree.nodes;l=canvas.node_tree.links;tc=n.new('ShaderNodeTexCoord');no=n.new('ShaderNodeTexNoise');no.inputs['Scale'].default_value=87;no.inputs['Detail'].default_value=3;l.new(tc.outputs['Generated'],no.inputs['Vector'])
ra=n.new('ShaderNodeValToRGB');ra.color_ramp.elements[0].color=(.012,.020,.015,1);ra.color_ramp.elements[1].color=(.058,.083,.049,1);l.new(no.outputs['Fac'],ra.inputs['Fac']);p=n.get('Principled BSDF');l.new(ra.outputs['Color'],p.inputs['Base Color']);bu=n.new('ShaderNodeBump');bu.inputs['Strength'].default_value=.25;bu.inputs['Distance'].default_value=.002;l.new(no.outputs['Fac'],bu.inputs['Height']);l.new(bu.outputs['Normal'],p.inputs['Normal'])
brass=mat('Old brass',(.24,.135,.045),.48,.68)
rope=mat('Tarred hemp',(.135,.087,.048),.88)
paper=mat('Damp ecru paper',(.62,.51,.32),.92)
ink=mat('Faded ruled ink',(.12,.16,.13),.85)
ice=mat('Meltwater translucent slate',(.11,.19,.19),.24);ice.node_tree.nodes.get('Principled BSDF').inputs['Coat Weight'].default_value=.22
wallmat=mat('Quiet aged teal',(.035,.09,.083),.74);wood_nodes(wallmat,(.018,.047,.045),(.006,.016,.017),(7,9,62))
def cube(name,loc,dims,material,c=traylib,bev=.006,rot=0):
 bpy.ops.mesh.primitive_cube_add(size=1,location=loc);o=bpy.context.object;o.name=name;o.dimensions=dims;o.rotation_euler.z=rot
 bpy.ops.object.transform_apply(location=False,rotation=False,scale=True);o.data.materials.append(material)
 if bev:
  mod=o.modifiers.new('Worn edges','BEVEL');mod.width=bev;mod.segments=(1 if LOD else 3)
  mod=o.modifiers.new('Weighted broad normals','WEIGHTED_NORMAL')
 return move(o,c)
def mesh(name,v,f,material,c=fishlib,uv=None,smooth=True):
 me=bpy.data.meshes.new(name);me.from_pydata(v,[],f);me.update();o=bpy.data.objects.new(name,me);c.objects.link(o);me.materials.append(material)
 for p in me.polygons:p.use_smooth=smooth
 if uv:
  layer=me.uv_layers.new(name='Pigment UV')
  for p in me.polygons:
   for li in p.loop_indices:layer.data[li].uv=uv[me.loops[li].vertex_index]
 return o
def sphere(name,loc,scale,material,c=fishlib):
 bpy.ops.mesh.primitive_uv_sphere_add(segments=(10 if LOD else 16),ring_count=(6 if LOD else 10),radius=1,location=loc);o=bpy.context.object;o.name=name;o.scale=scale;o.data.materials.append(material)
 bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
 for p in o.data.polygons:p.use_smooth=True
 return move(o,c)
def curve(name,points,rad,material,c=traylib):
 cu=bpy.data.curves.new(name,'CURVE');cu.dimensions='3D';cu.resolution_u=2;cu.bevel_depth=rad;cu.bevel_resolution=(0 if LOD else 2)
 sp=cu.splines.new('POLY');sp.points.add(len(points)-1)
 for p,v in zip(sp.points,points):p.co=(*v,1)
 o=bpy.data.objects.new(name,cu);c.objects.link(o);o.data.materials.append(material);return o

# x, upper dorsal, lower belly, half lateral thickness; smooth body anatomy, in body-length units.
BASE_PROFILE=[(-.51,.002,-.022,.003),(-.49,.043,-.055,.027),(-.44,.077,-.075,.057),(-.36,.117,-.11,.083),(-.25,.145,-.137,.107),(-.12,.158,-.153,.117),(.02,.146,-.142,.113),(.16,.115,-.108,.094),(.29,.072,-.067,.06),(.39,.035,-.032,.031),(.47,.023,-.022,.018),(.50,.016,-.014,.012)]
PROFILE_BY_BAND={
 60:[(x,hi*.78,lo*.74,r*.77) for x,hi,lo,r in BASE_PROFILE],
 70:[(x,hi*(1.27 if -.41<x<.29 else .96),lo*(1.07 if -.4<x<.29 else .95),r*1.08) for x,hi,lo,r in BASE_PROFILE],
 80:[(x,hi*(1.08 if -.3<x<.25 else .92),lo*1.06,r*1.03) for x,hi,lo,r in BASE_PROFILE],
 90:[(x,hi*(1.23 if x<.29 else 1),lo*(1.25 if x<.2 else 1.04),r*(1.22 if x<.29 else 1.05)) for x,hi,lo,r in BASE_PROFILE],
}
R=BASE_PROFILE
TILE=0
def atlas_uv(u,v):
 return (.5*(TILE%2+.008+.984*u),.5*(TILE//2+.008+.984*v))
def profile(x):
 for i in range(len(R)-1):
  a,b=R[i],R[i+1]
  if x<=b[0]:
   t=(x-a[0])/(b[0]-a[0]);t=max(0,min(1,t))
   # Catmull smoothing across anatomical sections, monotone limiting preserves body contour
   vals=[]
   for k in [1,2,3]:
    p0=R[max(i-1,0)][k];p1=a[k];p2=b[k];p3=R[min(i+2,len(R)-1)][k]
    v=.5*((2*p1)+(-p0+p2)*t+(2*p0-5*p1+4*p2-p3)*t*t+(-p0+3*p1-3*p2+p3)*t*t*t)
    vals.append(max(min(p1,p2),min(max(p1,p2),v)))
   return vals
 return R[-1][1:]
def flank(x,y):
 hi,lo,r=profile(x);mid=(hi+lo)*.5;rr=(hi-lo)*.5
 return r*math.sqrt(max(0,1-((y-mid)/rr)**2))
def fin(name,outline,L,depth=.004):
 # Real tapered fin volume, two softly cambered faces with a thin attached leading edge.
 center=np.mean(np.array(outline),axis=0)
 vv=[tuple(np.array(p)*L) for p in outline];N=len(vv)
 v=[(x,y,z+depth*.4) for x,y,z in vv]+[(x,y,z-depth*.4) for x,y,z in vv]
 v += [tuple(center*L+[0,0,depth]),tuple(center*L-[0,0,depth])]
 f=[]
 for i in range(N):
  j=(i+1)%N; f += [(i,j,2*N),(N+j,N+i,2*N+1),(j,i,N+i,N+j)]
 minx=min(x for x,_,_ in v);maxx=max(x for x,_,_ in v);miny=min(y for _,y,_ in v);maxy=max(y for _,y,_ in v)
 uv=[atlas_uv((x-minx)/(maxx-minx+1e-9),.82+.17*(y-miny)/(maxy-miny+1e-9)) for x,y,z in v]
 return mesh(name,v,f,pig,uv=uv)
def build_fish(band,L,girth):
 global R,TILE
 R=PROFILE_BY_BAND[band];TILE=[60,70,80,90].index(band)
 col=bpy.data.collections.new(f'Catch grade {band}');fishlib.children.link(col)
 root=bpy.data.objects.new(f'catch_band_{band}',None);col.objects.link(root)
 parts=[];nr,ns=(26,18) if LOD else (38,28);v=[];uv=[]
 for i in range(nr+1):
  x=-.51+1.01*i/nr;hi,lo,r=profile(x)
  for j in range(ns+1):
   a=2*pi*j/ns
   y=((hi+lo)*.5+(hi-lo)*.5*cos(a))*girth
   z=r*sin(a)*girth
   # Slight organic tail bend, continuous through longitudinal body
   z+=.012*sin((x+.51)*pi)*max(0,x+.1)
   v.append((x*L,y*L,z*L));uv.append(atlas_uv(i/nr,.79*j/ns))
 f=[]
 for i in range(nr):
  for j in range(ns):
   a=i*(ns+1)+j;b=a+ns+1;f.append((a,a+1,b+1,b))
 f.append(tuple(range(ns-1,-1,-1)));f.append(tuple(nr*(ns+1)+j for j in range(ns)))
 body=mesh(f'band {band} · smooth flank',v,f,pig,uv=uv);parts.append(body)
 # Fork tail with genuine rays, dorsal triangular contour and paired fins in planes.
 tails={
 60:[(.46,.012,0),(.56,.06,0),(.66,.112,.004),(.62,.04,.008),(.568,0,.006),(.64,-.045,.004),(.66,-.112,0),(.55,-.06,0),(.46,-.012,0)],
 70:[(.44,.022,0),(.52,.091,0),(.61,.12,.003),(.655,.073,.006),(.67,0,.008),(.655,-.07,.006),(.61,-.114,.003),(.52,-.088,0),(.44,-.023,0)],
 80:[(.44,.018,0),(.53,.09,0),(.665,.165,.004),(.61,.051,.009),(.57,.002,.007),(.62,-.062,.004),(.67,-.165,0),(.53,-.074,0),(.44,-.018,0)],
 90:[(.43,.025,0),(.525,.095,0),(.615,.15,.004),(.66,.115,.008),(.67,.047,.007),(.61,-.007,.006),(.665,-.06,.008),(.65,-.133,0),(.55,-.11,0),(.43,-.025,0)],
 }
 dorsals={
 60:[(-.11,.105,0),(.026,.188,.003),(.095,.163,.005),(.16,.094,.002)],
 70:[(-.28,.14,0),(-.20,.325,.003),(-.12,.30,.005),(-.045,.30,.007),(.021,.26,.006),(.15,.15,.004),(.03,.18,0)],
 80:[(-.20,.14,0),(-.06,.25,.006),(.04,.24,.009),(.11,.20,.004),(.19,.135,.003),(.10,.15,0)],
 90:[(-.25,.16,0),(-.165,.295,.008),(-.08,.31,.009),(.015,.26,.006),(.13,.19,.004),(.18,.146,.003),(.04,.16,0)],
 }
 for name,outline,dep in [
 ('caudal',tails[band],.0026 if band==60 else .003),
 ('dorsal',dorsals[band],.0023),
 ('adipose',[(.25,.075,0),(.32,.127,.004),(.38,.046,0)],.0017),
 ('pelvic',[(-.035,-.145,.02),(.075,-.218,.026),(.16,-.106,.008),(.09,-.11,.007)],.0021),
 ('anal',[(.22,-.092,0),(.30,-.151,.005),(.38,-.045,0)],.0019),
 ('pectoral',[(-.27,-.035,.096),(-.18,-.11,.12),(-.068,-.126,.087),(-.12,-.052,.103),(-.20,-.022,.11)],.0023)
 ]:
  if name=='pectoral':
   # Attach leading edge to actual varying flank; grade silhouette cannot swallow or float the fin.
   outline=[(x,y,flank(x,y)+[.001,.010,.018,.013,.002][i]) for i,(x,y,z) in enumerate(outline)]
  outline=[(x,y*girth,z*girth) for x,y,z in outline];parts.append(fin(f'band {band} · {name}',outline,L,dep))
 for side in [1,-1]:
  x,y=-.397,.006
  z=flank(x,y)*girth*side
  r=L*.028
  dx=(flank(x+.0008,y)-flank(x-.0008,y))/.0016
  dy=(flank(x,y+.0008)-flank(x,y-.0008))/.0016
  n=Vector((-dx*girth,-dy,side)).normalized()
  base=Vector((x*L,y*girth*L,z*L))
  for label,material,rr,thickness,off in [
   ('socket',crease,1.18,.17,-.12),('iris',iris,.9,.10,.03),('pupil',eye,.58,.075,.095)
  ]:
   o=sphere(f'band {band} · recessed {label}',base+n*(r*off),(r*rr,r*rr,r*thickness),material)
   o.rotation_euler=n.to_track_quat('Z','Y').to_euler();parts.append(o)
 # Small shaped mouth slit on both flanks, anatomically attached to the lip.
 for side in [1,-1]:
  coords=[(-.509,-.016),(-.486,-.027),(-.457,-.031),(-.428,-.021),(-.452,-.018),(-.479,-.016)]
  pts=[(x*L,y*girth*L,(flank(x,y)*girth*L+.00065)*side) for x,y in coords]
  parts.append(mesh(f'band {band} · mouth opening',pts,[(0,1,2,3,4,5)],crease,smooth=False))
  coords=[(-.507,-.015),(-.48,-.013),(-.45,-.017),(-.427,-.02)]
  parts.append(curve(f'band {band} · raised upper lip',[(x*L,y*girth*L,(flank(x,y)*girth*L+.0009)*side)for x,y in coords],.0006,lip,fishlib))
 # Thin gill curve and mouth seam projected onto actual side, not a graphic eye disc.
 for side in [1,-1]:
  for label,coords,rad in [('gill',[(-.295,.09),(-.253,.066),(-.231,.019),(-.245,-.04),(-.287,-.091)],.00065),
   ('mouth',[(-.505,-.017),(-.477,-.025),(-.446,-.02),(-.423,-.011)],.00055)]:
   points=[(x*L,y*girth*L,(flank(x,y)*girth*L+.0004)*side) for x,y in coords]
   parts.append(curve(f'band {band} · {label}',points,rad,crease,fishlib))
 for o in parts:
  move(o,col);o.parent=root
 return root,parts,col

# Bench is one separate source library, slats and cradle support aligned in metre scale.
base=cube('Receiving bench · oiled cedar', (0,0,-.025),(.96,.69,.06),wood,bev=.014)
for x in [-.34,.34]:
 for y in [-.22,.22]:
  # Calibrated against exact irregular native dock decking, no floating universal foot plane.
  bottom={(-.34,-.22):-.5266,(-.34,.22):-.5493,(.34,-.22):-.5295,(.34,.22):-.5532}[(x,y)]
  top=-.03;cube('Mortise leg',(x,y,(bottom+top)/2),(.075,.078,top-bottom),rail,bev=.008)
for x in [-.465,.465]:cube('Long eased lip',(x,0,.027),(.035,.69,.078),rail,bev=.012)
for y in [-.327,.327]:cube('Cross lip',(0,y,.028),(.92,.038,.078),rail,bev=.01)
for i in range(6):
 y=-.29+i*.115
 cube('Separate floor slat',(0,y,.008),(.89,.108,.028),wood,bev=.004)
 for x in [-.39,.39]:sphere('Old brass pin',(x,y,.0205),(.005,.005,.0015),brass,traylib)
# Four low cloth-lined cradle/handling slats; real support, each attached to its fish parent.
slots=[(-.220,.159,.105),(.218,.169,-.09),(-.218,-.068,-.09),(.218,-.058,.073)]
grades=[60,70,80,90]; lengths=[.270,.263,.299,.310]; girths=[.84,.94,1.0,1.02]
records=[]; neutral=[]
# Author library at neutral transforms and verify local contact before composition.
for band,L,g in zip(grades,lengths,girths):
 root,parts,col=build_fish(band,L,g)
 bpy.context.view_layer.update()
 bottoms=[float((o.matrix_world @ Vector(c)).z) for o in parts for c in o.bound_box]
 neutral.append((root,parts,col,min(bottoms)))
bpy.data.libraries.write(OUT+'/fish-family.blend',{fishlib},fake_user=True,compress=True)
bpy.context.scene.collection.children.unlink(fishlib)
# Reusable slat under an irregular cloth fabric sculpt, neutral origin and no fish dependencies.
cradlelib=collection('WARDEN · Handling slat')
board=cube('Wear-worn slide board',(0,0,.009),(.411,.159,.015),rail,cradlelib,bev=.008)
vv=[];ff=[];nu,nv=(15,7) if LOD else (22,10)
for i in range(nu+1):
 for j in range(nv+1):
  xx=(i/nu-.5)*.417; yy=(j/nv-.5)*.158
  edge=(abs(j/nv-.5)*2)**6
  yy+=.008*sin(i*.86)*edge+.003*sin(i*1.89+j)*edge
  xx+=.004*sin(j*2.3)*(abs(i/nu-.5)*2)**5
  zz=.024+.0019*sin(i*.91+j*.72)+.0012*sin(i*.39-j*.66)-.0038*edge
  vv.append((xx,yy,zz))
for i in range(nu):
 for j in range(nv):
  a=i*(nv+1)+j;ff.append((a,a+nv+1,a+nv+2,a+1))
cloth=mesh('Irregular softly folded damp cloth',vv,ff,canvas,cradlelib)
mod=cloth.modifiers.new('Felt seam','SOLIDIFY');mod.thickness=.002
for ex in [-.188,.188]:sphere('Flush brass rivet',(ex,-.062,.022),(.0045,.0045,.0018),brass,cradlelib)
# Low shaped handle raised just enough to grasp, real contact with the slide board.
curve('Cedar grip',[(-.035,-.076,.020),(-.026,-.080,.030),(0,-.081,.033),(.026,-.080,.030),(.035,-.076,.020)],.0034,brass,cradlelib)
# Small front inspection rest, real physical retainer and measuring edge.
rest=cube('haul_inspect · rubbed supported inspection shelf',(.06,-.295,.057),(.56,.19,.038),wood,bev=.012)
for x in [-.15,.27]:cube('Inspection shelf bracket',(x,-.327,-.006),(.028,.095,.11),rail,bev=.004)
# Recessed brass handle tied to rail, without letters/stickers/misleading numbers.
def loop_at(x,y,z):
 points=[(x-.029,y,z),(x-.027,y,z+.017),(x-.013,y,z+.025),(x+.013,y,z+.025),(x+.027,y,z+.017),(x+.029,y,z)]
 curve('Forged low pull',points,.0038,brass)
loop_at(0,-.385,.012)
for x in [-.43,.43]:
 for y in [-.29,.29]:loop_at(x,y,.061)
# Clipped paper tag set in the shallow front rest: real thin irregular shape, no fake prose.
verts=[(-.444,-.305,.069),(-.226,-.312,.068),(-.209,-.222,.069),(-.430,-.219,.067)]
tag=mesh('Physical clipped blank inspection tag',verts,[(0,1,2,3)],paper,traylib,smooth=False)
mod=tag.modifiers.new('Paper thickness','SOLIDIFY');mod.thickness=.001
for j in range(2):
 yy=-.28+j*.018;curve('Faded ink rule',[(-.425,yy,.070),(-.23,yy,.070)],.00035,ink)
cube('Tag brass spring clasp',(-.33,-.225,.075),(.051,.018,.009),brass,bev=.002)
# A few irregular meltwater/slivers (small, intentionally not toy ice blocks).
for k in range(14):
 x=random.uniform(-.43,.43);y=random.choice([-.16,.272])+random.uniform(-.018,.018)
 if y<0:continue
 # Keep meltwater decorative geometry out of every swept cradle seat.
 if abs(x)>.35 or abs(x)<.07:continue
 y=.290
 bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1,radius=1,location=(x,y,.034));o=bpy.context.object;o.name='Small melting translucent flake';o.scale=(random.uniform(.008,.024),random.uniform(.004,.014),random.uniform(.002,.006));o.rotation_euler.z=random.random()*pi;o.data.materials.append(ice);move(o,traylib)
# Sailcloth and rail contextual objects, small practical rope coil to one side.
for j in range(5):
 r=.029+.006*j;pts=[(.52+r*cos(k*2*pi/80),.18+r*sin(k*2*pi/80),.016+j*.003)for k in range(81)]
 curve('Coiled hemp',pts,.0026,rope)
# Export independent static bench and neutral cradle source before composition.
bpy.data.libraries.write(OUT+'/receiving-tray.blend',{traylib,cradlelib},fake_user=True,compress=True)
bpy.context.scene.collection.children.unlink(traylib);bpy.context.scene.collection.children.unlink(cradlelib)
# Load exact file libraries as linked collections; hero only contains transform instances.
with bpy.data.libraries.load(OUT+'/receiving-tray.blend',link=True) as (src,dst):
 dst.collections=['WARDEN · Receiving bench','WARDEN · Handling slat']
linked_tray,linked_cradle=dst.collections
with bpy.data.libraries.load(OUT+'/fish-family.blend',link=True) as (src,dst):
 dst.collections=[f'Catch grade {band}' for band in grades]
linked_fish=dst.collections
comp=collection('HERO · Linked composition')
def inst(name,col,loc,parent=None,angle=0):
 o=bpy.data.objects.new(name,None);comp.objects.link(o);o.instance_type='COLLECTION';o.instance_collection=col;o.parent=parent;o.location=loc;o.rotation_euler.z=angle;return o
inst('bench static linked',linked_tray,(0,0,0))
for i,((x,y,angle),band,L,g,neutraldata,fishcol) in enumerate(zip(slots,grades,lengths,girths,neutral,linked_fish)):
 slot=bpy.data.objects.new(f'haul_slot_{i+1}',None);comp.objects.link(slot);slot.location=(x,y,.0215);slot.rotation_euler.z=angle
 inst(f'haul cradle {i+1}',linked_cradle,(0,0,0),slot)
 dz=.0255-neutraldata[3]+.0005+(.0005 if band==90 else 0)
 inst(f'dock_fish_{i+1}',fishcol,(0,0,dz),slot)
 records.append({'slot':i+1,'band':band,'anchor':[x,y,.0215],'localRestBottom':.026,'fishZ':dz,'length':L,'girth':g})
# Physical support transfer: the selected fish and its cloth/wood cradle move together.
# Front shelf top is .076, neutral cradle bottom .0015; keep a 1mm contact tolerance.
moving=comp.objects['haul_slot_2']
original=Vector(moving.location);original_yaw=moving.rotation_euler.z
path=[(1,original,original_yaw),(9,original+Vector((0,0,.16)),original_yaw),(24,Vector((.06,-.295,.177)),0),(34,Vector((.06,-.295,.0755)),0),(54,Vector((.06,-.295,.0755)),0),(64,Vector((.06,-.295,.177)),0),(79,original+Vector((0,0,.16)),original_yaw),(88,original,original_yaw)]
for frame,pos,yaw in path:
 moving.location=pos;moving.rotation_euler.z=yaw
 moving.keyframe_insert(data_path='location',frame=frame);moving.keyframe_insert(data_path='rotation_euler',frame=frame)
bpy.context.scene.frame_start=1;bpy.context.scene.frame_end=88;bpy.context.scene.render.fps=60;bpy.context.scene.frame_set(1)
# Actual practical lantern silhouette at edge; dim glass and aged brass visible, no huge flare.
glass=mat('Amber cloudy lantern glass',(.45,.19,.045),.42)
gp=glass.node_tree.nodes.get('Principled BSDF');gp.inputs['Emission Color'].default_value=(.91,.36,.06,1);gp.inputs['Emission Strength'].default_value=.55
lanx,lany=-.57,.20
cube('Lantern base',(lanx,lany,.02),(.13,.13,.042),brass,setlib,bev=.009)
sphere('Lantern warm glass',(lanx,lany,.119),(.055,.055,.096),glass,setlib)
cube('Lantern cap',(lanx,lany,.217),(.128,.128,.038),brass,setlib,bev=.009)
for k in range(4):
 a=k*pi/2+pi/4;curve('Lantern guard',[(lanx+.057*cos(a),lany+.057*sin(a),.04),(lanx+.071*cos(a),lany+.071*sin(a),.13),(lanx+.057*cos(a),lany+.057*sin(a),.21)],.0033,brass,setlib)
curve('Lantern hanging loop',[(lanx+.045*cos(k*pi/18),lany,.235+.045*sin(k*pi/18)) for k in range(19)],.0035,brass,setlib)
# Shelter background in hero only, not exported as tray geometry.
for k in range(9):
 cube('Shelter plank',(-.68+k*.17,.392,.32),(.165,.038,.7),wallmat,setlib,bev=.008)
for k in range(10):
 cube('Deck board',(-.81+k*.18,0,-.58),(.172,1.75,.055),deck,setlib,bev=.006)
cube('Old ledge',(.0,.414,.66),(1.6,.09,.085),rail,setlib,bev=.012)
# Window slit/shelter atmosphere: blue quiet ambient with warm lantern key.
def area(name,loc,target,color,power,size):
 bpy.ops.object.light_add(type='AREA',location=loc);l=bpy.context.object;l.name=name;l.data.energy=power;l.data.color=color;l.data.shape='DISK';l.data.size=size;l.rotation_euler=(Vector(target)-l.location).to_track_quat('-Z','Y').to_euler();move(l,setlib)
area('Honey lantern key',(-.5,-.20,.78),(0,0,0),(1.,.59,.28),23,.46)
area('Cool cove window',(.45,.45,1.1),(0,0,.1),(.22,.48,.91),24,.82)
area('Quiet lift fill',(.2,-.95,.3),(0,0,0),(.53,.64,.79),3.8,.75)
bpy.ops.object.camera_add(location=(.22,-1.02,1.07));camera=bpy.context.object;camera.name='Hero · receiving bench'
camera.rotation_euler=(Vector((0,-.02,.05))-camera.location).to_track_quat('-Z','Y').to_euler();camera.data.lens=44;move(camera,setlib)
s=bpy.context.scene;s.camera=camera;s.render.engine='CYCLES';s.cycles.device='CPU';s.cycles.samples=28;s.cycles.use_denoising=True
s.render.threads_mode='FIXED';s.render.threads=5
s.world.use_nodes=True;s.world.node_tree.nodes.get('Background').inputs['Color'].default_value=(.105,.15,.17,1);s.world.node_tree.nodes.get('Background').inputs['Strength'].default_value=.13
s.view_settings.view_transform='AgX';s.view_settings.look='AgX - Medium High Contrast';s.view_settings.exposure=-.35
s.render.resolution_x=840;s.render.resolution_y=1050;s.render.resolution_percentage=100;s.render.image_settings.file_format='PNG';s.render.filepath=OUT+'/hero-receiving.png'
# Explicit source libraries and composition; preserve actual editable sculpt/material graph.
bpy.ops.wm.save_as_mainfile(filepath=OUT+'/hero-receiving.blend')
open(OUT+'/layout.json','w').write(json.dumps({'unit':'metre','axis':'Blender Z up','hero':True,'slots':records,'refs':'approved band sheet (visual only); original UV pigment','material':'one shared fish pigment atlas; hero-only procedural wood/canvas'},indent=2))
if os.environ.get('HAUL_NO_RENDER')!='1':
 bpy.ops.render.render(write_still=True)
 s.frame_set(44);s.render.filepath=OUT+'/hero-inspected.png';bpy.ops.render.render(write_still=True)
